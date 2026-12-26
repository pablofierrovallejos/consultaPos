import { Component, ElementRef, HostListener, NgZone, OnDestroy, OnInit, ViewChild } from '@angular/core';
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
type Vista = 'barras' | 'lineas' | 'ganancia';

/** Gráfico de líneas propio (SVG): ngx-charts no permite montos sobre los puntos */
interface PuntoLinea { x: number; y: number; valor: number; etiqueta: string; texto: string; ty: number; }
interface SerieLinea { nombre: string; color: string; puntos: string; circulos: PuntoLinea[]; }
interface GraficoLineas {
  ancho: number; alto: number;
  ejeY: { y: number; texto: string }[];
  meses: { x: number; etiqueta: string; texto: string; seleccionado: boolean }[];
  series: SerieLinea[];
  ceroY: number; banda: number; izq: number; der: number; arriba: number; abajo: number;
}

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
  vista: Vista = (['barras', 'lineas', 'ganancia'] as Vista[]).includes(localStorage.getItem(VISTA_KEY) as Vista)
    ? localStorage.getItem(VISTA_KEY) as Vista : 'barras';
  datosBarras: any[] = [];
  /** Vista "Ganancia": una barra por mes con el resultado; verde si ganó, rojo si perdió */
  datosGanancia: any[] = [];
  coloresGanancia: { name: string; value: string }[] = [];
  esquemaGanancia: Color = { name: 'ganancia', selectable: true, group: ScaleType.Ordinal, domain: ['#059669'] };
  lineas: GraficoLineas | null = null;
  /** Pantalla angosta (celular): sin montos en las 24 barras, que no caben */
  pantallaAngosta = window.matchMedia('(max-width: 720px)').matches;
  private medida = { ancho: 0, alto: 0 };
  private observador?: ResizeObserver;

  /** Caja del gráfico de líneas: se mide para dibujar el SVG en píxeles reales (texto nítido) */
  @ViewChild('cajaLineas') set cajaLineas(el: ElementRef<HTMLElement> | undefined) {
    this.observador?.disconnect();
    if (!el) { return; }
    this.observador = new ResizeObserver(([e]) => this.zona.run(() => {
      const { width, height } = e.contentRect;
      if (Math.abs(width - this.medida.ancho) > 1 || Math.abs(height - this.medida.alto) > 1) {
        this.medida = { ancho: width, alto: height };
        this.armarLineas();
      }
    }));
    this.observador.observe(el.nativeElement);
  }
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

  constructor(private api: ApiService, private zona: NgZone) {}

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
    this.observador?.disconnect();
  }

  @HostListener('window:resize')
  onResize(): void { this.pantallaAngosta = window.matchMedia('(max-width: 720px)').matches; }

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

  cambiarVista(v: Vista): void {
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
    this.datosGanancia = this.comparativa.map(m => ({ name: m.etiqueta, value: m.resultado }));
    this.coloresGanancia = this.comparativa.map(m => ({ name: m.etiqueta, value: m.resultado < 0 ? '#dc2626' : '#059669' }));
    this.armarLineas();
  }

  /** Calcula el SVG del gráfico de líneas (escalas, puntos y posición de cada monto) */
  armarLineas(): void {
    const { ancho, alto } = this.medida;
    if (!this.comparativa.length || ancho < 200 || alto < 150) { this.lineas = null; return; }
    const izq = 58, der = 16, arriba = 22, abajo = 30;
    const series = [
      { nombre: 'Ventas', color: '#1d4ed8', valores: this.comparativa.map(m => m.ventas) },
      { nombre: 'Gastos', color: '#f97316', valores: this.comparativa.map(m => m.gastos) },
      { nombre: 'Resultado', color: '#059669', valores: this.comparativa.map(m => m.resultado) }
    ];
    const todos = series.flatMap(s => s.valores);
    const paso = this.pasoEje(Math.max(...todos, 1) - Math.min(...todos, 0));
    const minimo = Math.floor(Math.min(0, ...todos) / paso) * paso;
    const maximo = Math.ceil(Math.max(...todos, 1) * 1.08 / paso) * paso;
    const alturaUtil = alto - arriba - abajo;
    const y = (v: number) => arriba + (maximo - v) / (maximo - minimo) * alturaUtil;
    const banda = (ancho - izq - der) / this.comparativa.length;
    const x = (i: number) => izq + banda * (i + 0.5);
    const ejeY: { y: number; texto: string }[] = [];
    for (let v = minimo; v <= maximo + 1e-6; v += paso) { ejeY.push({ y: y(v), texto: this.fmtEje(v) }); }

    // Posición de los montos: en cada mes, el valor más alto arriba de su punto y el más bajo abajo
    const lineasSvg: SerieLinea[] = series.map(s => ({
      nombre: s.nombre, color: s.color,
      puntos: s.valores.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' '),
      circulos: s.valores.map((v, i) => ({ x: x(i), y: y(v), valor: v, etiqueta: this.comparativa[i].etiqueta,
                                           texto: this.fmtCorto(v), ty: -9 }))
    }));
    // Poco espacio por mes (celular): solo los montos del mes seleccionado y meses alternados en el eje
    const compacto = banda < 52;
    const sel = this.comparativa.findIndex(m => m.clave === this.claveMes(this.mes));
    if (compacto) {
      lineasSvg.forEach(s => s.circulos.forEach((c, i) => { if (i !== sel) { c.texto = ''; } }));
    }
    this.comparativa.forEach((_, i) => {
      const orden = lineasSvg.map(s => s.circulos[i]).sort((a, b) => a.y - b.y);   // de arriba hacia abajo
      orden[orden.length - 1].ty = 17;                                               // el más bajo: debajo
      if (orden.length > 2 && orden[1].y - orden[0].y < 14) { orden[1].ty = 17; }    // medio muy cerca del alto
    });
    this.lineas = {
      ancho, alto, ejeY, series: lineasSvg, ceroY: y(0), banda, izq, der, arriba, abajo,
      meses: this.comparativa.map((m, i) => ({
        x: x(i), etiqueta: m.etiqueta, seleccionado: i === sel,
        texto: !compacto ? m.etiqueta : (i === sel || (i % 2 === (this.comparativa.length - 1) % 2 && Math.abs(i - sel) > 1)) ? m.etiqueta.split(' ')[0] : ''
      }))
    };
  }

  private pasoEje(rango: number): number {
    const bruto = rango / 5;
    const pot = Math.pow(10, Math.floor(Math.log10(bruto || 1)));
    return [1, 2, 2.5, 5, 10].map(f => f * pot).find(p => p >= bruto) || pot * 10;
  }

  seleccionarMesPorEtiqueta(etiqueta: string): void {
    this.seleccionarMesDelGrafico({ name: etiqueta });
  }

  trackSerie(_: number, s: SerieLinea): string { return s.nombre; }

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

  /** Montos sobre barras y puntos: "951 mil", "1,04 M", "-120 mil"; sin texto para 0 */
  readonly fmtCorto = (v: any): string => {
    const n = Math.round(Number(v) || 0);
    if (!n) { return ''; }
    const abs = Math.abs(n), signo = n < 0 ? '-' : '';
    if (abs >= 999_500) { return signo + (abs / 1_000_000).toFixed(2).replace('.', ',').replace(/,?0+$/, '') + ' M'; }
    if (abs >= 1_000) { return `${signo}${Math.round(abs / 1_000)} mil`; }
    return String(n);
  };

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
