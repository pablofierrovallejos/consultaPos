#!/usr/bin/env python3
"""Despliegue del front de ventas (servicio-ng-front-vtas) en dell (192.168.2.93), desde este PC.

    py -3.12 desplegar.py                       (menú)
    py -3.12 desplegar.py --estado
    py -3.12 desplegar.py --subir minor         (patch | minor | major: solo cambia package.json)
    py -3.12 desplegar.py --desplegar
    py -3.12 desplegar.py --volver-a v1.56.0
    py -3.12 desplegar.py --probar              (compila y valida en dell; no publica ni despliega)

No necesita instalar nada ni Docker en este PC: usa el `ssh` del sistema con tu llave y pide una vez
la contraseña de sudo de dell, que no se guarda (para no escribirla: variable DESPLEGAR_PASSWORD).

Qué hace "Desplegar", en orden:
  1. Lee la versión de package.json y el commit actual. Si la versión ya está publicada, ofrece subirla.
  2. Envía a dell el código de este repo (solo archivos que git conoce: sin node_modules, dist ni .env).
  3. En dell construye la imagen 96552333aa/servicio-ng-front-vtas:v<versión>, comprueba que su
     version.json tenga la versión y el commit esperados y la publica en Docker Hub (sesión de dell).
     Mientras tanto la versión actual sigue atendiendo.
  4. La despliega con /opt/apps/bin/deploy-compose.sh (health check y vuelta atrás automática) y
     verifica /assets/version.json. Si no coincide, vuelve a la versión anterior.
  5. Ofrece crear y subir el tag git v<versión>.

Volver atrás = "Volver a una versión anterior" (no construye nada: usa la imagen ya publicada).
"""
import argparse
import getpass
import io
import json
import os
import re
import subprocess
import sys
import tarfile
import urllib.request
from pathlib import Path

PROYECTO = Path(__file__).resolve().parent
IMAGEN = '96552333aa/servicio-ng-front-vtas'
DELL = {'nombre': 'dell', 'host': '192.168.2.93', 'usuario': 'pablo', 'puerto': 8080,
        'app': 'servicio-ng-front-vtas', 'deploy': '/opt/apps/bin/deploy-compose.sh',
        'carpeta': '/opt/apps/servicio-ng-front-vtas'}
PUBLICO = 'https://ventas.heladeriaserrano.cl'
SEMVER = re.compile(r'^(\d+)\.(\d+)\.(\d+)$')

# Nunca salen de este PC (además de lo que ignora .gitignore)
EXCLUIDOS = re.compile(r'(^|/)(\.env[^/]*|desplegar\.py|.*\.md|leeme\.txt|Jenkinsfile)$|(^|/)__pycache__/', re.I)

for _s in (sys.stdout, sys.stderr):
    if hasattr(_s, 'reconfigure'):
        _s.reconfigure(encoding='utf-8', errors='replace')


def titulo(t): print(f'\n== {t}')
def ok(t): print(f'  [OK] {t}')
def aviso(t): print(f'  [AVISO] {t}')


def confirmar(pregunta):
    return input(f'  {pregunta} [s/N]: ').strip().lower() in ('s', 'si', 'sí')


# ---------- Versión y git (en este PC) ----------
def git(*args, check=True):
    r = subprocess.run(['git', *args], cwd=PROYECTO, capture_output=True, text=True, encoding='utf-8')
    if check and r.returncode:
        raise RuntimeError(f"git {' '.join(args)}: {r.stderr.strip()}")
    return r.stdout.strip()


def version_local():
    return json.loads((PROYECTO / 'package.json').read_text(encoding='utf-8'))['version']


def cambios_sin_commitear():
    """Cambios sin commitear en archivos que entran a la imagen (no cuenta desplegar.py, *.md, leeme...)."""
    lineas = git('status', '--porcelain', '--untracked-files=all', '--', '.').splitlines()
    return [l for l in lineas if not EXCLUIDOS.search(l[3:].strip('"'))]


def commit_local():
    """Commit corto; con '-dirty' si hay cambios sin commitear que entran a la imagen (como gen-version.js)."""
    sha = git('rev-parse', '--short=7', 'HEAD')
    return f'{sha}-dirty' if cambios_sin_commitear() else sha


def siguiente(version, parte):
    m = SEMVER.match(version)
    if not m:
        raise RuntimeError(f'La versión de package.json no es X.Y.Z: {version}')
    a, b, c = map(int, m.groups())
    return {'major': f'{a + 1}.0.0', 'minor': f'{a}.{b + 1}.0', 'patch': f'{a}.{b}.{c + 1}'}[parte]


def leer(ruta):
    with open(ruta, encoding='utf-8', newline='') as f:   # newline='': conserva CRLF/LF tal cual
        return f.read()


def guardar(ruta, texto):
    with open(ruta, 'w', encoding='utf-8', newline='') as f:
        f.write(texto)


def escribir_version(nueva):
    """Cambia solo la línea de versión (diff mínimo, mismos finales de línea) y valida los JSON."""
    pj, pl = PROYECTO / 'package.json', PROYECTO / 'package-lock.json'
    texto = leer(pj)
    texto, n = re.subn(r'("version":\s*")[^"]+(")', rf'\g<1>{nueva}\g<2>', texto, count=1)
    if n != 1:
        raise RuntimeError('No se encontró "version" en package.json')
    json.loads(texto)
    guardar(pj, texto)
    if pl.exists():
        lock = leer(pl)
        # 1) versión del lockfile raíz  2) packages[""] (la app misma)
        lock, n1 = re.subn(r'^(\s{2}"version":\s*")[^"]+(")', rf'\g<1>{nueva}\g<2>', lock, count=1, flags=re.M)
        lock, n2 = re.subn(r'("":\s*\{\s*"name":\s*"[^"]*",\s*"version":\s*")[^"]+(")', rf'\g<1>{nueva}\g<2>', lock, count=1)
        datos = json.loads(lock)
        if datos.get('version') != nueva or datos.get('packages', {}).get('', {}).get('version') != nueva:
            raise RuntimeError('No se pudo actualizar package-lock.json (formato inesperado)')
        guardar(pl, lock)


def subir_version(parte=None, preguntar_commit=True):
    titulo('Subir versión')
    actual = version_local()
    if not parte:
        print(f'  Versión actual: {actual}')
        print(f"    1) patch  → {siguiente(actual, 'patch')}   (corrección pequeña)")
        print(f"    2) minor  → {siguiente(actual, 'minor')}   (cambio normal)")
        print(f"    3) major  → {siguiente(actual, 'major')}   (cambio grande)")
        parte = {'1': 'patch', '2': 'minor', '3': 'major'}.get(input('  Opción [Enter = 2]: ').strip() or '2')
        if not parte:
            print('  Cancelado')
            return None
    nueva = siguiente(actual, parte)
    escribir_version(nueva)
    ok(f'package.json y package-lock.json: {actual} → {nueva}')
    if preguntar_commit and confirmar(f'¿Hacer commit "release {nueva}" (package.json y package-lock.json)?'):
        git('add', 'package.json', 'package-lock.json')
        git('commit', '-m', f'release {nueva}')
        ok(f'Commit {git("rev-parse", "--short=7", "HEAD")} en {git("branch", "--show-current")}')
        if confirmar('¿Subirlo a GitHub (git push)?'):
            git('push')
            ok('Subido')
    return nueva


# ---------- Consultas sin sudo ----------
def tags_docker_hub():
    try:
        with urllib.request.urlopen(f'https://hub.docker.com/v2/repositories/{IMAGEN}/tags?page_size=100', timeout=10) as r:
            return [t['name'] for t in json.load(r)['results']]
    except Exception as e:
        aviso(f'No se pudo consultar Docker Hub ({e})')
        return None


def ordenar_tags(tags):
    """v1.57.0 > v1.9.0 > v53 (las versiones antiguas vNN quedan al final)."""
    def clave(t):
        m = SEMVER.match(t[1:]) if t.startswith('v') else None
        return (1, *map(int, m.groups())) if m else (0, int(t[1:]) if t[1:].isdigit() else 0, 0, 0)
    return sorted(tags, key=clave, reverse=True)


def version_servida(base):
    # Cloudflare rechaza el agente por defecto de Python (403): se usa uno propio
    pedido = urllib.request.Request(f'{base}/assets/version.json', headers={'User-Agent': 'Mozilla/5.0 (desplegar.py consultaPos)'})
    try:
        with urllib.request.urlopen(pedido, timeout=8) as r:
            return json.load(r)
    except Exception as e:
        return {'error': str(e)}


def ssh(comando, entrada=b'', capturar=False):
    r = subprocess.run(['ssh', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15',
                        f"{DELL['usuario']}@{DELL['host']}", comando],
                       input=entrada, stdout=subprocess.PIPE if capturar else None)
    return r.returncode, (r.stdout or b'').decode('utf-8', 'replace').strip()


def ssh_en_vivo(comando, entrada):
    """Muestra la salida a medida que llega y además la devuelve."""
    with subprocess.Popen(['ssh', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15',
                           f"{DELL['usuario']}@{DELL['host']}", comando],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as p:
        p.stdin.write(entrada)
        p.stdin.close()
        lineas = []
        for cruda in p.stdout:
            linea = cruda.decode('utf-8', 'replace').rstrip()
            lineas.append(linea)
            print('    ' + linea, flush=True)
    return p.returncode, '\n'.join(lineas)


def clave_sudo():
    clave = os.environ.get('DESPLEGAR_PASSWORD') or getpass.getpass(f"  Contraseña sudo de {DELL['usuario']}@{DELL['host']}: ")
    clave = (clave + '\n').encode()
    codigo, _ = ssh("sudo -S -p '' true", clave)
    if codigo == 255:
        raise RuntimeError(f"No se pudo conectar por SSH a {DELL['host']}")
    if codigo:
        raise RuntimeError('Contraseña de sudo incorrecta')
    return clave


def estado():
    titulo('Estado')
    print(f'  Este PC:  package.json {version_local()} · commit {commit_local()} · rama {git("branch", "--show-current")}')
    for nombre, base in (('dell', f"http://{DELL['host']}:{DELL['puerto']}"), ('público', PUBLICO)):
        v = version_servida(base)
        print(f"  {nombre:8}  " + (f"v{v.get('version')} · commit {v.get('commit')} · build {v.get('buildDate', '')[:16]}"
                                    if 'version' in v else f"sin version.json ({v.get('error', 'versión antigua')})"))
    tags = tags_docker_hub()
    if tags is not None:
        print('  Docker Hub: ' + ', '.join(ordenar_tags(tags)[:8]) + (' …' if len(tags) > 8 else ''))
    codigo, salida = ssh(f"cat {DELL['carpeta']}/.env; echo '--- últimos despliegues:'; tail -n 8 {DELL['carpeta']}/deploy-history.log",
                         capturar=True)
    if codigo == 255:
        aviso(f"No se pudo conectar por SSH a {DELL['host']}")
    else:
        print('  dell (deploy-compose):')
        for linea in salida.splitlines():
            print('    ' + linea)


# ---------- Despliegue (en dell, como root) ----------
SCRIPT_REMOTO = r'''set -euo pipefail
APP=@APP@; IMG=@IMAGEN@; VER=@VER@; SHA=@SHA@; CTX=@CTX@; PUERTO=@PUERTO@; DEPLOY=@DEPLOY@; MODO=@MODO@
TAG="v$VER"
[ "$MODO" = probar ] && TAG="prueba-$VER-$(date +%s)"   # etiqueta local temporal: no choca con versiones publicadas
HUB="env DOCKER_CONFIG=/home/pablo/.docker docker"   # sesión de Docker Hub de pablo en dell
falla() { echo "ERROR: $*"; exit 1; }
como_deployer() { sudo -u deployer "$DEPLOY" "$@"; }

exec 9>/var/lock/desplegar-front-vtas.lock
flock -n 9 || falla "ya hay otro despliegue en curso"

echo "== En marcha: $(como_deployer status "$APP" | sed -n 's/^IMAGE_TAG=//p'). Versión nueva: $TAG (commit $SHA)"
if [ "$MODO" != probar ] && $HUB manifest inspect "$IMG:$TAG" >/dev/null 2>&1; then
  falla "$TAG ya está publicada en Docker Hub: suba la versión (no se sobrescriben imágenes)"
fi

echo "== Construyendo la imagen (la versión actual sigue funcionando)"
docker build --progress plain --build-arg VERSION="$VER" --build-arg GIT_SHA="$SHA" -t "$IMG:$TAG" "$CTX" 2>&1 \
  | grep -E '^#[0-9]+ (\[|DONE|ERROR)|ERROR|error' || true
docker image inspect "$IMG:$TAG" >/dev/null 2>&1 || falla "no se pudo construir la imagen; no se tocó nada"

echo "== Validando la imagen"
V=$(docker run --rm --network none --entrypoint cat "$IMG:$TAG" /usr/share/nginx/html/assets/version.json | tr -d ' \n') \
  || falla "no se pudo leer version.json de la imagen; no se tocó nada"
echo "   version.json: $V"
case "$V" in *"\"version\":\"$VER\""*"\"commit\":\"$SHA\""*) ;; *) docker rmi "$IMG:$TAG" >/dev/null || true
  falla "la imagen no trae la versión/commit esperados; no se tocó nada";; esac

if [ "$MODO" = probar ]; then
  docker rmi "$IMG:$TAG" >/dev/null
  echo "Prueba correcta: la imagen compila y trae $VER / $SHA. Se borró; no se publicó ni desplegó nada."
  exit 0
fi

echo "== Publicando en Docker Hub"
$HUB push "$IMG:$TAG" | tail -n 1 || falla "no se pudo publicar en Docker Hub; no se tocó nada"

echo "== Desplegando con deploy-compose (health check y vuelta atrás automática)"
como_deployer deploy "$APP" "$TAG" || falla "deploy-compose no pudo dejar $TAG (si correspondía, ya volvió a la anterior)"

echo "== Verificando /assets/version.json"
for _ in $(seq 12); do
  R=$(curl -fs -m 5 "http://127.0.0.1:$PUERTO/assets/version.json?ts=$(date +%s)" | tr -d ' \n' || true)
  case "$R" in *"\"version\":\"$VER\""*"\"commit\":\"$SHA\""*) echo "   Verificado: $R"; echo "Versión desplegada: $TAG"; exit 0;; esac
  sleep 5
done
echo "   Se esperaba $VER / $SHA y responde: ${R:-nada}. Volviendo a la versión anterior"
como_deployer rollback "$APP" || true
falla "verificación fallida; se volvió a la versión anterior"
'''


def armar_contexto():
    """Empaqueta en memoria los archivos que git conoce (incluye cambios sin commitear)."""
    listado = git('ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '.')
    archivos = [a for a in listado.split('\0') if a and (PROYECTO / a).is_file() and not EXCLUIDOS.search(a)]
    if 'Dockerfile' not in archivos:
        raise RuntimeError('No se encontró el Dockerfile junto a desplegar.py')
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode='w:gz') as tar:
        for rel in archivos:
            tar.add(str(PROYECTO / rel), arcname='ctx/' + rel)
    print(f'  {len(archivos)} archivos, {buf.tell() / 1024:.0f} KB')
    return buf.getvalue()


def ejecutar_en_dell(script, clave, contexto=None, prefijo='desplegar-front'):
    """Sube contexto y script a un directorio temporal y lo corre como root con setsid
    (si se corta la conexión, dell termina el trabajo solo y deja el registro)."""
    codigo, tmp = ssh(f'd=$(mktemp -d /tmp/{prefijo}.XXXXXX) && ' + ('tar -xzf - -C "$d" && ' if contexto else '') + 'echo "$d"',
                      contexto or b'', capturar=True)
    if codigo or not re.fullmatch(rf'/tmp/{prefijo}\.\w+', tmp):
        raise RuntimeError('No se pudo preparar el directorio temporal en dell')
    script = script.replace('@CTX@', f'{tmp}/ctx')
    if ssh(f'cat > {tmp}/script.sh', script.encode('utf-8'))[0]:
        raise RuntimeError('No se pudo enviar el script a dell')
    lanzador = (f'setsid bash {tmp}/script.sh > {tmp}/log 2>&1 < /dev/null & p=$!; '
                f'tail -n +1 -f --pid=$p {tmp}/log; wait $p; e=$?; rm -rf {tmp}; exit $e')
    try:
        codigo, salida = ssh_en_vivo(f"sudo -S -p '' bash -c '{lanzador}'", clave)
    except KeyboardInterrupt:
        raise RuntimeError(f'Dejaste de ver el progreso, pero dell sigue. Registro: {tmp}/log')
    if codigo == 255:
        raise RuntimeError(f'Se cortó la conexión; dell sigue solo. Registro: {tmp}/log')
    return codigo, salida


def probar():
    titulo('Probar la construcción en dell (no publica ni despliega)')
    version, sha = version_local(), commit_local()
    print(f'  Se compila v{version} ({sha}) en dell, se valida y se borra. Producción no se toca.')
    contexto = armar_contexto()
    clave = clave_sudo()
    script = SCRIPT_REMOTO
    for nombre, valor in {'APP': DELL['app'], 'IMAGEN': IMAGEN, 'VER': version, 'SHA': sha,
                          'PUERTO': DELL['puerto'], 'DEPLOY': DELL['deploy'], 'MODO': 'probar'}.items():
        script = script.replace(f'@{nombre}@', str(valor))
    titulo('En dell')
    codigo, _ = ejecutar_en_dell(script, clave, contexto)
    if codigo:
        raise RuntimeError('La prueba falló; el detalle está arriba')
    ok('La imagen compila y trae la versión y el commit correctos')


def desplegar(no_interactivo=False):
    titulo(f"Desplegar en {DELL['nombre']} ({DELL['host']}:{DELL['puerto']})")
    version, sha = version_local(), commit_local()
    tags = tags_docker_hub() or []
    if f'v{version}' in tags:
        print(f'  v{version} ya está publicada en Docker Hub: hay que subir la versión.')
        if no_interactivo or not confirmar('¿Subir la versión ahora (minor)?'):
            print('  Cancelado')
            return
        version = subir_version('minor')
        sha = commit_local()
    if sha.endswith('-dirty'):
        aviso('Hay cambios sin commitear en consultaPos-web: se despliegan tal cual y el commit queda como '
              f'"{sha}" (no reproducible desde git).')
        for linea in cambios_sin_commitear()[:10]:
            print('      ' + linea)
    actual = version_servida(f"http://{DELL['host']}:{DELL['puerto']}")
    print(f"  En dell: v{actual.get('version', '?')} ({actual.get('commit', '?')})  →  nueva: v{version} ({sha})")
    print('  Corte del servicio: menos de 1 segundo al cambiar el contenedor.')
    if not no_interactivo and not confirmar(f'¿Desplegar v{version}?'):
        print('  Cancelado')
        return

    titulo('Preparando el código')
    contexto = armar_contexto()
    clave = clave_sudo()

    script = SCRIPT_REMOTO
    for nombre, valor in {'APP': DELL['app'], 'IMAGEN': IMAGEN, 'VER': version, 'SHA': sha,
                          'PUERTO': DELL['puerto'], 'DEPLOY': DELL['deploy'], 'MODO': 'desplegar'}.items():
        script = script.replace(f'@{nombre}@', str(valor))
    titulo('En dell')
    codigo, _ = ejecutar_en_dell(script, clave, contexto)
    if codigo:
        raise RuntimeError('No se desplegó; el detalle está arriba')

    publico = version_servida(PUBLICO)
    ok(f"v{version} desplegada en dell · {PUBLICO}: v{publico.get('version', '?')} ({publico.get('commit', '?')})")
    if not sha.endswith('-dirty') and not no_interactivo and confirmar(f'¿Crear el tag git v{version} y subirlo a GitHub?'):
        try:
            git('tag', '-a', f'v{version}', '-m', f'release {version} (desplegada en dell)')
            git('push', 'origin', f'v{version}')
            ok(f'Tag v{version} creado y subido')
        except RuntimeError as e:
            aviso(f'La versión quedó desplegada, pero el tag no: {e}')


def volver_a(tag=None):
    titulo('Volver a una versión anterior (sin construir: usa la imagen publicada)')
    tags = ordenar_tags(tags_docker_hub() or [])
    if not tag:
        actual = version_servida(f"http://{DELL['host']}:{DELL['puerto']}")
        print(f"  En dell: v{actual.get('version', '?')}")
        print('  Publicadas: ' + ', '.join(tags[:10]))
        tag = input(f'  Versión [Enter = {tags[1] if len(tags) > 1 else "-"}]: ').strip() or (tags[1] if len(tags) > 1 else '')
    if tags and tag not in tags:
        raise RuntimeError(f'{tag} no está publicada en Docker Hub')
    if not re.fullmatch(r'v[0-9][0-9A-Za-z._-]*', tag or ''):
        raise RuntimeError(f'Versión inválida: {tag!r}')
    if not confirmar(f'¿Desplegar {tag} en dell?'):
        print('  Cancelado')
        return
    clave = clave_sudo()
    codigo, _ = ssh_en_vivo(f"sudo -S -p '' -u deployer {DELL['deploy']} deploy {DELL['app']} {tag}", clave)
    if codigo:
        raise RuntimeError('No se pudo desplegar esa versión (deploy-compose ya dejó la anterior si correspondía)')
    ok(f'dell en {tag}')


MENU = '''
 FRONT DE VENTAS (servicio-ng-front-vtas) - DESPLIEGUE EN DELL
 -------------------------------------------------------------
  1) Estado (este PC, dell, público y Docker Hub)
  2) Subir versión (package.json: patch / minor / major)
  3) Desplegar la versión de package.json en dell
  4) Volver a una versión anterior
  5) Probar la construcción en dell (no publica ni despliega)
  0) Salir
'''


def menu():
    while True:
        print(MENU)
        opcion = input(' Opción: ').strip()
        try:
            if opcion == '0':
                return
            if opcion == '1':
                estado()
            elif opcion == '2':
                subir_version()
            elif opcion == '3':
                desplegar()
            elif opcion == '4':
                volver_a()
            elif opcion == '5':
                probar()
            else:
                print('  Opción no válida')
                continue
        except (Exception, KeyboardInterrupt) as e:
            print(f'\n  [ERROR] {e or type(e).__name__}')
        input('\n Enter para volver al menú...')


def main():
    p = argparse.ArgumentParser(description='Despliegue del front de ventas en dell')
    p.add_argument('--estado', action='store_true')
    p.add_argument('--subir', choices=('patch', 'minor', 'major'), help='solo cambia package.json y package-lock.json')
    p.add_argument('--desplegar', action='store_true', help='despliega la versión de package.json (sin preguntas)')
    p.add_argument('--volver-a', metavar='VERSION', help='ej. v1.56.0')
    p.add_argument('--probar', action='store_true', help='compila y valida en dell sin publicar ni desplegar')
    a = p.parse_args()
    if not any(vars(a).values()):
        return menu()
    try:
        if a.subir:
            subir_version(a.subir, preguntar_commit=False)
        if a.desplegar:
            desplegar(no_interactivo=True)
        if a.volver_a:
            volver_a(a.volver_a)
        if a.probar:
            probar()
        if a.estado:
            estado()
    except (RuntimeError, subprocess.CalledProcessError) as e:
        sys.exit(f'  [ERROR] {e}')


if __name__ == '__main__':
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        print()
