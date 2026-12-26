import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { forkJoin, Observable, of, Subscription } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { Color, ScaleType } from '@swimlane/ngx-charts';
import { ApiService } from '../../service/api.service';

/** Un gasto tal como lo entrega ms-gastos (/api/gastos) */
interface Gasto {
  idgasto: number;
  fechahora: string;        // ISO local, ej. 2026-11-04T13:12:04
  nombregasto: string;
  items: number | null;
  total: number;
  nota: string | null;
}

/** Resumen de ventas de un mes (calculado aquí desde la API de ventas) */
interface ResumenVentas { total: number; efectivo: number; tarjeta: number; otros: number; cantidad: number; }

type Estado = 'ganancia' | 'perdida' | 'equilibrado';

/** Un mes de la comparativa ventas vs gastos */
interface MesComparado {
  clave: string;            // 'YYYY-MM'
  etiqueta: string;         // 'Nov 26'
  nombre: string;           // 'Noviembre 2026'
  ventas: number;
  gastos: number;
  cantidadGastos: number;
  resultado: number;
  estado: Estado;
  ventasCompletas: boolean; // false si no se pudo leer la venta de ese mes
}

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const VENTANA = 12;                                  // meses de la comparativa
const COOKIE_TOTALES = 'cpos_ventas_anio_';          // misma caché que "Ventas por año" del home
const COOKIE_VERSION = 'v1';
const VISTA_KEY = 'gastos-vista-comparativa';

/**
 * Gastos (antes: iframe del contenedor ms-gastos). La pantalla vive aquí; ms-gastos quedó solo como
 * API JSON (listar, agregar, eliminar, resumen mensual). Las ventas se leen de la API de ventas.
 */
@Component({
  selector: 'app-gastos',
  templateUrl: './gastos.component.html',
  styleUrls: ['../../shared/estilos/ui-base.css', './gastos.component.css']
})
export class GastosComponent implements OnInit, OnDestroy {

  // Mes seleccionado (primer día) y fin de la ventana de 12 meses (= mes seleccionado)
  mes = this.primerDia(new Date());
  readonly hoy = new Date();
  ultimaActualizacion: Date | null = null;

  // Gastos del mes
  gastos: Gasto[] = [];
  totalGastosMes = 0;
  cargandoGastos = false;
  errorGastos = '';
  busqueda = '';

  // Ventas del mes
  ventasMes: ResumenVentas | null = null;
  cargandoVentasMes = false;
  errorVentasMes = '';

  // Comparativa 12 meses
  comparativa: MesComparado[] = [];
  primerMesConGastos: string | null = null;
  cargandoComparativa = false;
  errorComparativa = '';
  vista: 'barras' | 'lineas' = (localStorage.getItem(VISTA_KEY) as any) === 'lineas' ? 'lineas' : 'barras';
  datosBarras: any[] = [];
  datosLineas: any[] = [];
  coloresSeries: { name: string; value: string }[] = [
    { name: 'Ventas', value: '#1d4ed8' },
    { name: 'Gastos', value: '#f97316' },
    { name: 'Resultado', value: '#059669' }
  ];
  esquema: Color = { name: 'gastos', selectable: true, group: ScaleType.Ordinal, domain: ['#1d4ed8', '#f97316', '#059669'] };

  // Nuevo gasto
  mostrarNuevo = false;
  guardando = false;
  nuevo = { nombregasto: '', items: null as number | null, total: null as number | null, nota: '' };
  errorNuevo = '';

  // Eliminar
  aEliminar: Gasto | null = null;
  eliminando = false;

  // Avisos
  aviso: { tipo: 'success' | 'error'; texto: string } | null = null;
  private avisoTimer: any;

  private subs: Subscription[] = [];
  private cacheVentasAnio = new Map<number, number[]>();

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.cargarTodo();
    this.registrarAuditoriaConsultaGastos();
  }

  /** Auditoría de acceso, igual que antes de la migración (módulo /gastos, "Consulta Gastos") */
  private async registrarAuditoriaConsultaGastos(): Promise<void> {
    try {
      const geo = await this.obtenerGeolocalizacion();
      this.api.registrarAuditoria({
        hostorigen: 'localhost',
        modulo: '/gastos',
        accionrealizada: 'Consulta Gastos',
        usuario: 'hp',
        detalles: `Acceso al módulo de gastos | Mes: ${this.nombreMes} | Precisión: ${geo.precision}`,
        dataprocesada: JSON.stringify({
          fecha_acceso: new Date().toISOString(),
          url: window.location.href,
          mes_consulta: this.nombreMes,
          fecha_consulta: this.fechaIso(new Date()),
          geolocalizacion: { precision: geo.precision, isp: 'Desconocido' }
        }),
        latitud: geo.lat,
        longitud: geo.lon,
        ciudad: 'Desconocida',
        region: 'Desconocida',
        pais: 'Chile'
      }).subscribe({ error: e => console.warn('Auditoría gastos no registrada:', e) });
    } catch (e) {
      console.warn('Auditoría gastos no registrada:', e);
    }
  }

  /** GPS si el navegador lo permite (máx. 10 s); si no, coordenadas por defecto */
  private obtenerGeolocalizacion(): Promise<{ lat: number; lon: number; precision: string }> {
    const defecto = { lat: -33.4489, lon: -70.6693, precision: 'low' };
    return new Promise(resolve => {
      if (!navigator.geolocation) { resolve(defecto); return; }
      const t = setTimeout(() => resolve(defecto), 10000);
      navigator.geolocation.getCurrentPosition(
        p => { clearTimeout(t); resolve({ lat: p.coords.latitude, lon: p.coords.longitude, precision: p.coords.accuracy < 100 ? 'high' : 'medium' }); },
        () => { clearTimeout(t); resolve(defecto); },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    });
  }

  ngOnDestroy(): void {
    this.subs.forEach(s => s.unsubscribe());
    clearTimeout(this.avisoTimer);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.mostrarNuevo && !this.guardando) { this.cerrarNuevo(); }
    if (this.aEliminar && !this.eliminando) { this.aEliminar = null; }
  }

  // ---------- Navegación de meses ----------
  get nombreMes(): string { return `${MESES[this.mes.getMonth()]} ${this.mes.getFullYear()}`; }
  get esMesActual(): boolean { return this.claveMes(this.mes) === this.claveMes(this.hoy); }

  cambiarMes(delta: number): void {
    const nuevo = new Date(this.mes.getFullYear(), this.mes.getMonth() + delta, 1);
    if (nuevo > this.primerDia(this.hoy)) { return; }
    this.mes = nuevo;
    this.cargarTodo();
  }

  irHoy(): void {
    if (this.esMesActual) { return; }
    this.mes = this.primerDia(this.hoy);
    this.cargarTodo();
  }

  /** Mover la ventana de 12 meses (como "Período anterior / posterior" de la versión anterior) */
  moverPeriodo(delta: number): void {
    let nuevo = new Date(this.mes.getFullYear(), this.mes.getMonth() + delta * VENTANA, 1);
    if (nuevo > this.primerDia(this.hoy)) { nuevo = this.primerDia(this.hoy); }
    this.mes = nuevo;
    this.cargarTodo();
  }

  get hayPeriodoAnterior(): boolean {
    if (!this.primerMesConGastos) { return false; }
    const inicioVentana = this.claveMes(new Date(this.mes.getFullYear(), this.mes.getMonth() - (VENTANA - 1), 1));
    return inicioVentana > this.primerMesConGastos;
  }

  get hayPeriodoPosterior(): boolean { return !this.esMesActual; }

  get rangoVentana(): string {
    const ini = new Date(this.mes.getFullYear(), this.mes.getMonth() - (VENTANA - 1), 1);
    return `${this.etiquetaCorta(ini)} a ${this.etiquetaCorta(this.mes)}`;
  }

  seleccionarMesDelGrafico(evento: any): void {
    // Barras agrupadas: { name: 'Ventas', series: 'Nov 26' }; líneas: { name: 'Nov 26', series: 'Ventas' }
    const etiqueta = this.comparativa.some(m => m.etiqueta === evento?.series) ? evento.series : evento?.name;
    const m = this.comparativa.find(x => x.etiqueta === etiqueta);
    if (m && m.clave !== this.claveMes(this.mes)) {
      const [a, mm] = m.clave.split('-').map(Number);
      this.mes = new Date(a, mm - 1, 1);
      this.cargarTodo();
    }
  }

  cambiarVista(v: 'barras' | 'lineas'): void {
    this.vista = v;
    localStorage.setItem(VISTA_KEY, v);
  }

  refrescar(): void { this.cargarTodo(true); }

  // ---------- Carga ----------
  cargarTodo(forzar = false): void {
    this.subs.forEach(s => s.unsubscribe());
    this.subs = [];
    this.cargarGastosMes();
    this.cargarVentasMes();
    this.cargarComparativa(forzar);
  }

  private cargarGastosMes(): void {
    this.cargandoGastos = true;
    this.errorGastos = '';
    const clave = this.claveMes(this.mes);
    this.subs.push(this.api.getGastosMes(clave).subscribe({
      next: r => {
        this.gastos = r?.gastos || [];
        this.totalGastosMes = Number(r?.total) || 0;
        this.cargandoGastos = false;
        this.ultimaActualizacion = new Date();
      },
      error: e => {
        this.gastos = [];
        this.totalGastosMes = 0;
        this.errorGastos = this.mensajeError(e, 'No se pudieron cargar los gastos');
        this.cargandoGastos = false;
      }
    }));
  }

  /** Ventas del mes por medio de pago: una consulta por día (hasta hoy), igual que antes */
  private cargarVentasMes(): void {
    this.cargandoVentasMes = true;
    this.errorVentasMes = '';
    this.ventasMes = null;
    const dias: Observable<any[] | null>[] = [];
    const fin = new Date(this.mes.getFullYear(), this.mes.getMonth() + 1, 0).getDate();
    for (let d = 1; d <= fin; d++) {
      const dia = new Date(this.mes.getFullYear(), this.mes.getMonth(), d);
      if (dia > this.hoy) { break; }
      dias.push(this.api.getVentasDia(this.fechaIso(dia)).pipe(map(v => Array.isArray(v) ? v : []), catchError(() => of(null))));
    }
    if (!dias.length) {
      this.ventasMes = { total: 0, efectivo: 0, tarjeta: 0, otros: 0, cantidad: 0 };
      this.cargandoVentasMes = false;
      return;
    }
    this.subs.push(forkJoin(dias).subscribe(respuestas => {
      const r: ResumenVentas = { total: 0, efectivo: 0, tarjeta: 0, otros: 0, cantidad: 0 };
      let fallidos = 0;
      for (const ventas of respuestas) {
        if (ventas === null) { fallidos++; continue; }
        for (const v of ventas) {
          const monto = Number(v?.totalimporte) || 0;
          const tipo = String(v?.tipopago || '').trim().toUpperCase();
          r.total += monto;
          r.cantidad++;
          if (tipo === 'EFECTIVO') { r.efectivo += monto; } else if (tipo === 'TARJETA') { r.tarjeta += monto; } else { r.otros += monto; }
        }
      }
      this.ventasMes = r;
      this.errorVentasMes = fallidos ? `No se pudieron leer las ventas de ${fallidos} día(s); el total puede estar incompleto.` : '';
      this.cargandoVentasMes = false;
    }));
  }

  /** Ventas vs gastos de los 12 meses que terminan en el mes seleccionado */
  private cargarComparativa(forzar: boolean): void {
    this.cargandoComparativa = true;
    this.errorComparativa = '';
    const meses = Array.from({ length: VENTANA }, (_, i) => new Date(this.mes.getFullYear(), this.mes.getMonth() - (VENTANA - 1) + i, 1));
    const anios = [...new Set(meses.map(m => m.getFullYear()))];
    const gastos$ = this.api.getGastosResumenMensual(this.claveMes(meses[0]), this.claveMes(meses[meses.length - 1]));
    const ventas$ = forkJoin(anios.map(a => this.ventasDelAnio(a, forzar).pipe(map(t => [a, t] as [number, (number | null)[]]))));
    this.subs.push(forkJoin([gastos$, ventas$]).subscribe({
      next: ([resumen, ventasAnios]) => {
        this.primerMesConGastos = resumen?.primer_mes || null;
        const porMes = new Map<string, { total: number; cantidad: number }>(
          (resumen?.meses || []).map((x: any) => [x.mes, { total: Number(x.total) || 0, cantidad: Number(x.cantidad) || 0 }]));
        const ventasPorAnio = new Map<number, (number | null)[]>(ventasAnios);
        let incompletas = 0;
        this.comparativa = meses.map(m => {
          const clave = this.claveMes(m);
          const v = ventasPorAnio.get(m.getFullYear())?.[m.getMonth()];
          if (v === null || v === undefined) { incompletas++; }
          const ventas = v || 0;
          const g = porMes.get(clave) || { total: 0, cantidad: 0 };
          const resultado = ventas - g.total;
          return {
            clave, etiqueta: this.etiquetaCorta(m), nombre: `${MESES[m.getMonth()]} ${m.getFullYear()}`,
            ventas, gastos: g.total, cantidadGastos: g.cantidad, resultado,
            estado: resultado > 0 ? 'ganancia' : resultado < 0 ? 'perdida' : 'equilibrado',
            ventasCompletas: v !== null && v !== undefined
          };
        });
        this.errorComparativa = incompletas ? `No se pudieron leer las ventas de ${incompletas} mes(es); se muestran en 0.` : '';
        this.armarGraficos();
        this.cargandoComparativa = false;
      },
      error: e => {
        this.comparativa = [];
        this.armarGraficos();
        this.errorComparativa = this.mensajeError(e, 'No se pudo cargar la comparativa');
        this.cargandoComparativa = false;
      }
    }));
  }

  /** Ventas por mes de un año. Años cerrados: de la cookie compartida con el home (no cambian). */
  private ventasDelAnio(anio: number, forzar: boolean): Observable<(number | null)[]> {
    const cerrado = anio < this.hoy.getFullYear();
    if (cerrado && !forzar) {
      const cache = this.cacheVentasAnio.get(anio) || this.leerCookieAnio(anio);
      if (cache) { this.cacheVentasAnio.set(anio, cache); return of(cache); }
    }
    const meses = Array.from({ length: 12 }, (_, m) => {
      if (new Date(anio, m, 1) > this.hoy) { return of(0); }
      return this.api.getEstadisticasVentasMes(`${anio}-${String(m + 1).padStart(2, '0')}-01`).pipe(
        map((dias: any[]) => (dias || []).reduce((t, d) => t + (Number(d?.value) || 0), 0)),
        catchError(() => of(null))
      );
    });
    return forkJoin(meses).pipe(map(totales => {
      if (cerrado && !totales.includes(null)) {
        this.cacheVentasAnio.set(anio, totales as number[]);
        this.guardarCookieAnio(anio, totales as number[]);
      }
      return totales;
    }));
  }

  private armarGraficos(): void {
    this.datosBarras = this.comparativa.map(m => ({
      name: m.etiqueta,
      series: [{ name: 'Ventas', value: m.ventas }, { name: 'Gastos', value: m.gastos }]
    }));
    this.datosLineas = [
      { name: 'Ventas', series: this.comparativa.map(m => ({ name: m.etiqueta, value: m.ventas })) },
      { name: 'Gastos', series: this.comparativa.map(m => ({ name: m.etiqueta, value: m.gastos })) },
      { name: 'Resultado', series: this.comparativa.map(m => ({ name: m.etiqueta, value: m.resultado })) }
    ];
  }

  // ---------- Resúmenes ----------
  get mesComparado(): MesComparado | undefined {
    return this.comparativa.find(m => m.clave === this.claveMes(this.mes));
  }

  /** Resultado del mes: ventas del mes (detalle diario) − gastos del mes */
  get resultadoMes(): number | null {
    return this.ventasMes ? this.ventasMes.total - this.totalGastosMes : null;
  }

  get estadoMes(): Estado {
    const r = this.resultadoMes ?? 0;
    return r > 0 ? 'ganancia' : r < 0 ? 'perdida' : 'equilibrado';
  }

  get totalesPeriodo(): { ventas: number; gastos: number; resultado: number; ganancia: number; perdida: number; equilibrado: number } {
    const t = { ventas: 0, gastos: 0, resultado: 0, ganancia: 0, perdida: 0, equilibrado: 0 };
    for (const m of this.comparativa) {
      t.ventas += m.ventas; t.gastos += m.gastos; t[m.estado]++;
    }
    t.resultado = t.ventas - t.gastos;
    return t;
  }

  get gastosFiltrados(): Gasto[] {
    const q = this.busqueda.trim().toLowerCase();
    return !q ? this.gastos : this.gastos.filter(g =>
      g.nombregasto.toLowerCase().includes(q) || (g.nota || '').toLowerCase().includes(q) || String(g.idgasto) === q);
  }

  get totalFiltrado(): number { return this.gastosFiltrados.reduce((t, g) => t + (Number(g.total) || 0), 0); }

  porcentaje(parte: number, total: number): number { return total > 0 ? Math.round((parte / total) * 100) : 0; }

  // ---------- Nuevo gasto ----------
  abrirNuevo(): void {
    this.nuevo = { nombregasto: '', items: null, total: null, nota: '' };
    this.errorNuevo = '';
    this.mostrarNuevo = true;
  }

  cerrarNuevo(): void {
    if (this.guardando) { return; }
    this.mostrarNuevo = false;
  }

  guardarNuevo(): void {
    const nombre = this.nuevo.nombregasto.trim();
    const total = this.nuevo.total;
    if (!nombre || total === null || total === undefined || String(total) === '') {
      this.errorNuevo = 'El nombre y el total son obligatorios.';
      return;
    }
    if (Number(total) < 0) {
      this.errorNuevo = 'El total no puede ser negativo.';
      return;
    }
    if (this.nuevo.items !== null && String(this.nuevo.items) !== '' && !Number.isInteger(Number(this.nuevo.items))) {
      this.errorNuevo = 'Items debe ser un número entero.';
      return;
    }
    this.guardando = true;
    this.errorNuevo = '';
    this.api.agregarGasto({
      nombregasto: nombre,
      total: Number(total),
      items: this.nuevo.items === null || String(this.nuevo.items) === '' ? null : Number(this.nuevo.items),
      nota: this.nuevo.nota.trim() || null
    }).subscribe({
      next: r => {
        this.guardando = false;
        this.mostrarNuevo = false;
        this.avisar('success', r?.mensaje || 'Gasto agregado correctamente.');
        // Se registra con la fecha y hora actuales: se muestra el mes en curso
        this.mes = this.primerDia(new Date());
        this.cargarTodo();
      },
      error: e => {
        this.guardando = false;
        this.errorNuevo = this.mensajeError(e, 'No se pudo guardar el gasto');
      }
    });
  }

  // ---------- Eliminar ----------
  pedirEliminar(g: Gasto): void { this.aEliminar = g; }

  confirmarEliminar(): void {
    if (!this.aEliminar) { return; }
    this.eliminando = true;
    const g = this.aEliminar;
    this.api.eliminarGasto(g.idgasto).subscribe({
      next: r => {
        this.eliminando = false;
        this.aEliminar = null;
        this.avisar('success', r?.mensaje || `Gasto '${g.nombregasto}' eliminado.`);
        this.cargarTodo();
      },
      error: e => {
        this.eliminando = false;
        this.aEliminar = null;
        this.avisar('error', this.mensajeError(e, 'No se pudo eliminar el gasto'));
      }
    });
  }

  // ---------- Formato ----------
  /** $ con punto de miles; decimales solo si el monto los tiene (ej. $2.500,50) */
  monto(valor: any): string {
    const n = Number(valor) || 0;
    const neg = n < 0;
    const abs = Math.abs(n);
    const entero = Math.trunc(Math.round(abs * 100) / 100);
    const cent = Math.round((abs - entero) * 100);
    const txt = String(entero).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (cent ? ',' + String(cent).padStart(2, '0') : '');
    return `${neg ? '-' : ''}$${txt}`;
  }

  montoConSigno(valor: number | null | undefined): string {
    const n = Number(valor) || 0;
    return n > 0 ? `+${this.monto(n)}` : this.monto(n);
  }

  readonly fmtEje = (v: any): string => {
    const n = Number(v);
    if (!Number.isInteger(n)) { return ''; }
    const abs = Math.abs(n);
    return abs >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace('.', ',')} M` : abs >= 1_000 ? `${Math.round(n / 1_000)} mil` : String(n);
  };

  /** '2026-11-04T13:12:04' → '04-nov-2026 13:12' (sin conversión de zona horaria) */
  fechaHora(iso: string): string {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    return m ? `${m[3]}-${MESES_CORTOS[Number(m[2]) - 1]}-${m[1]} ${m[4]}:${m[5]}` : String(iso || '');
  }

  etiquetaEstado(e: Estado): string { return e === 'ganancia' ? 'Ganancia' : e === 'perdida' ? 'Pérdida' : 'Equilibrado'; }

  mesDeEtiqueta(etiqueta: string): MesComparado | undefined { return this.comparativa.find(m => m.etiqueta === etiqueta); }

  trackGasto(_: number, g: Gasto): number { return g.idgasto; }

  // ---------- Utilidades ----------
  private primerDia(d: Date): Date { return new Date(d.getFullYear(), d.getMonth(), 1); }
  private claveMes(d: Date): string { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
  private fechaIso(d: Date): string { return `${this.claveMes(d)}-${String(d.getDate()).padStart(2, '0')}`; }
  private etiquetaCorta(d: Date): string {
    return `${MESES_CORTOS[d.getMonth()].replace(/^./, c => c.toUpperCase())} ${String(d.getFullYear()).slice(2)}`;
  }

  private mensajeError(e: any, base: string): string {
    const detalle = e?.error?.error || (e?.status === 0 ? 'sin conexión con el servidor' : e?.status ? `HTTP ${e.status}` : '');
    return detalle ? `${base}: ${detalle}` : base;
  }

  private avisar(tipo: 'success' | 'error', texto: string): void {
    this.aviso = { tipo, texto };
    clearTimeout(this.avisoTimer);
    this.avisoTimer = setTimeout(() => (this.aviso = null), 4000);
  }

  private leerCookieAnio(anio: number): number[] | null {
    const valor = document.cookie.split('; ').find(c => c.startsWith(COOKIE_TOTALES + anio + '='))?.split('=')[1] || '';
    const [version, datos] = decodeURIComponent(valor).split('|');
    if (version !== COOKIE_VERSION || !datos) { return null; }
    const t = datos.split('_').map(Number);
    return t.length === 12 && t.every(x => Number.isFinite(x) && x >= 0) ? t : null;
  }

  private guardarCookieAnio(anio: number, totales: number[]): void {
    const expira = new Date(Date.now() + 365 * 864e5).toUTCString();
    document.cookie = `${COOKIE_TOTALES}${anio}=${COOKIE_VERSION}|${totales.map(t => Math.round(t)).join('_')};expires=${expira};path=/`;
  }
}
