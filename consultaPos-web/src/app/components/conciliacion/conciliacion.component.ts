import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { Subscription } from 'rxjs';
import { Color, ScaleType } from '@swimlane/ngx-charts';
import { ApiService } from '../../service/api.service';

/** Un día de abonos Transbank, tal como lo entrega /api/abonos/transbank/{mes} (servicio-productos).
 *  Los datos los carga el cron transbank-scraper (Selenium) en MySQL; esta página solo los lee. */
interface Abono {
  id: number;
  fechaAbono: string;            // 'YYYY-MM-DD'
  montoVenta: number;
  comisiones: number;
  ivaComisiones: number;
  montoAnulaciones: number;
  devolucionComisiones: number;
  ivaDevolucion: number;
  montoCobros: number;
  ivaCobros: number;
  totalAbonos: number;
  archivoOrigen: string;
  fechaProcesamiento: string;    // ISO con zona
}

type Columna = keyof Pick<Abono, 'montoVenta' | 'comisiones' | 'ivaComisiones' | 'devolucionComisiones' | 'ivaDevolucion'
  | 'montoAnulaciones' | 'montoCobros' | 'ivaCobros' | 'totalAbonos'>;

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** Conciliación de abonos Transbank (mismo estilo que ventas y gastos) */
@Component({
  selector: 'app-conciliacion',
  templateUrl: './conciliacion.component.html',
  styleUrls: ['../../shared/estilos/ui-base.css', './conciliacion.component.css']
})
export class ConciliacionComponent implements OnInit, OnDestroy {

  mes = this.primerDia(new Date());
  readonly hoy = new Date();
  abonos: Abono[] = [];
  cargando = false;
  error = '';
  ultimaActualizacion: Date | null = null;
  pantallaAngosta = window.matchMedia('(max-width: 720px)').matches;

  // Gráficos (campos, no getters: ngx-charts re-dibuja con cada arreglo nuevo)
  datosDias: any[] = [];
  datosDistribucion: any[] = [];
  readonly esquemaDias: Color = { name: 'abonos', selectable: true, group: ScaleType.Ordinal, domain: ['#1d4ed8'] };
  readonly esquemaDistribucion: Color = { name: 'distribucion', selectable: true, group: ScaleType.Ordinal, domain: ['#1d4ed8', '#f97316', '#94a3b8'] };

  /** Columnas de la tabla (mismas que antes) */
  readonly columnas: { campo: Columna; titulo: string; fuerte?: boolean }[] = [
    { campo: 'montoVenta', titulo: 'Monto venta', fuerte: true },
    { campo: 'comisiones', titulo: 'Comisiones' },
    { campo: 'ivaComisiones', titulo: 'IVA comisiones' },
    { campo: 'devolucionComisiones', titulo: 'Devolución comisiones' },
    { campo: 'ivaDevolucion', titulo: 'IVA devolución' },
    { campo: 'montoAnulaciones', titulo: 'Anulaciones' },
    { campo: 'montoCobros', titulo: 'Cobros' },
    { campo: 'ivaCobros', titulo: 'IVA cobros' },
    { campo: 'totalAbonos', titulo: 'Total abono', fuerte: true }
  ];

  private sub?: Subscription;

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.cargar();
    this.registrarAuditoriaConsultaConciliacion();
  }

  ngOnDestroy(): void { this.sub?.unsubscribe(); }

  @HostListener('window:resize')
  onResize(): void { this.pantallaAngosta = window.matchMedia('(max-width: 720px)').matches; }

  // ---------- Mes ----------
  get nombreMes(): string { return `${MESES[this.mes.getMonth()]} ${this.mes.getFullYear()}`; }
  get esMesActual(): boolean { return this.claveMes(this.mes) === this.claveMes(this.hoy); }

  cambiarMes(delta: number): void {
    const nuevo = new Date(this.mes.getFullYear(), this.mes.getMonth() + delta, 1);
    if (nuevo > this.primerDia(this.hoy)) { return; }
    this.mes = nuevo;
    this.cargar();
  }

  irHoy(): void {
    if (this.esMesActual) { return; }
    this.mes = this.primerDia(this.hoy);
    this.cargar();
  }

  // ---------- Carga ----------
  cargar(): void {
    this.sub?.unsubscribe();
    this.cargando = true;
    this.error = '';
    this.sub = this.api.getAbonosTransbank(this.claveMes(this.mes)).subscribe({
      next: (data: Abono[]) => {
        this.abonos = Array.isArray(data) ? data : [];
        this.armarGraficos();
        this.cargando = false;
        this.ultimaActualizacion = new Date();
      },
      error: e => {
        this.abonos = [];
        this.armarGraficos();
        this.cargando = false;
        this.error = e?.status === 404
          ? 'El servicio de conciliación de Transbank no está disponible en el backend.'
          : 'No se pudo cargar la información de abonos Transbank.';
      }
    });
  }

  private armarGraficos(): void {
    const ordenados = [...this.abonos].sort((a, b) => a.fechaAbono.localeCompare(b.fechaAbono));
    this.datosDias = ordenados.map(a => ({ name: this.fechaCorta(a.fechaAbono), value: Number(a.totalAbonos) || 0, extra: a }));
    const distribucion = [
      { name: 'Abonado', value: Math.round(this.total('totalAbonos')) },
      { name: 'Costo Transbank', value: Math.round(this.costoTransbank) },
      { name: 'Anulaciones', value: Math.round(this.total('montoAnulaciones')) }
    ];
    this.datosDistribucion = distribucion.filter(d => d.value > 0);
  }

  // ---------- Totales ----------
  total(campo: Columna): number {
    return this.abonos.reduce((t, a) => t + (Number(a[campo]) || 0), 0);
  }

  /** Lo que cobra Transbank: comisiones + IVA + cobros + IVA, menos devoluciones de comisión (+ su IVA) */
  get costoTransbank(): number {
    return this.total('comisiones') + this.total('ivaComisiones') + this.total('montoCobros') + this.total('ivaCobros')
      - this.total('devolucionComisiones') - this.total('ivaDevolucion');
  }

  /** Costo como % de lo vendido con tarjeta */
  get tasaEfectiva(): number {
    const venta = this.total('montoVenta');
    return venta > 0 ? (this.costoTransbank / venta) * 100 : 0;
  }

  get ultimoAbono(): Abono | undefined {
    return this.abonos.reduce((u: Abono | undefined, a) => (!u || a.fechaAbono > u.fechaAbono ? a : u), undefined);
  }

  /** Última extracción del cron (fechaProcesamiento más reciente) */
  get ultimaExtraccion(): string {
    const f = this.abonos.map(a => a.fechaProcesamiento).filter(Boolean).sort().pop();
    return f ? this.fechaHora(f) : '';
  }

  columnaConDatos(campo: Columna): boolean { return this.abonos.some(a => Number(a[campo])); }

  // ---------- Formato ----------
  monto(valor: any): string {
    const n = Math.round(Number(valor) || 0);
    return `${n < 0 ? '-' : ''}$${String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
  }

  readonly fmtMonto = (v: any): string => this.monto(v);

  /** 3.4567 → "3,46" (coma decimal chilena) */
  pct(valor: number, decimales: number): string {
    return (Number(valor) || 0).toFixed(decimales).replace('.', ',');
  }
  readonly fmtPorcentaje = (v: any): string => String(Math.round(Number(v) || 0));

  /** Montos sobre las barras: "55.813" completo si caben, abreviado en pantallas angostas */
  readonly fmtBarra = (v: any): string => {
    const n = Math.round(Number(v) || 0);
    if (!n) { return ''; }
    if (!this.pantallaAngosta) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
    return n >= 1000 ? `${Math.round(n / 1000)} mil` : String(n);
  };

  readonly fmtEje = (v: any): string => {
    const n = Number(v);
    if (!Number.isInteger(n)) { return ''; }
    return Math.abs(n) >= 1000 ? `${Math.round(n / 1000)} mil` : String(n);
  };

  /** '2026-12-24' → '24-dic-2026' */
  fecha(iso: string): string {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}-${MESES_CORTOS[Number(m[2]) - 1]}-${m[1]}` : String(iso || '');
  }

  /** '2026-12-24' → '24 dic' (eje del gráfico) */
  fechaCorta(iso: string): string {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${Number(m[3])} ${MESES_CORTOS[Number(m[2]) - 1]}` : String(iso || '');
  }

  /** '2026-12-26T12:00:33.000-03:00' → '26-dic-2026 12:00' (hora tal como viene, sin convertir zona) */
  fechaHora(iso: string): string {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    return m ? `${m[3]}-${MESES_CORTOS[Number(m[2]) - 1]}-${m[1]} ${m[4]}:${m[5]}` : String(iso || '');
  }

  abonoDeEtiqueta(etiqueta: string): Abono | undefined {
    return this.datosDias.find(d => d.name === etiqueta)?.extra;
  }

  costoDe(a: Abono): number {
    return (Number(a.comisiones) || 0) + (Number(a.ivaComisiones) || 0) + (Number(a.montoCobros) || 0) + (Number(a.ivaCobros) || 0)
      - (Number(a.devolucionComisiones) || 0) - (Number(a.ivaDevolucion) || 0);
  }

  /** Conciliación de cada día: venta − costo − anulaciones debería dar el abono. Devuelve la diferencia (0 = cuadra). */
  diferencia(a: Abono): number {
    const esperado = (Number(a.montoVenta) || 0) - this.costoDe(a) - (Number(a.montoAnulaciones) || 0);
    const dif = (Number(a.totalAbonos) || 0) - esperado;
    return Math.abs(dif) < 1 ? 0 : dif;
  }

  /** Días cuyo abono no cuadra con venta − costo − anulaciones (posible lectura errónea del extractor) */
  get diasQueNoCuadran(): Abono[] { return this.abonos.filter(a => this.diferencia(a) !== 0); }

  trackAbono(_: number, a: Abono): number { return a.id; }

  // ---------- Utilidades ----------
  private primerDia(d: Date): Date { return new Date(d.getFullYear(), d.getMonth(), 1); }
  private claveMes(d: Date): string { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }

  // ---------- Auditoría (igual que antes) ----------
  private async registrarAuditoriaConsultaConciliacion(): Promise<void> {
    try {
      const geo = await this.obtenerGeolocalizacion();
      this.api.registrarAuditoria({
        hostorigen: 'localhost',
        modulo: '/conciliacion',
        accionrealizada: 'Consulta Conciliación',
        usuario: 'hp',
        detalles: `Acceso al módulo de conciliación | Precisión: ${geo.precision}`,
        dataprocesada: JSON.stringify({
          fecha_acceso: new Date().toISOString(),
          url: window.location.href,
          total_abonos: this.abonos.length,
          geolocalizacion: { precision: geo.precision, isp: 'Local' }
        }),
        latitud: geo.lat,
        longitud: geo.lon,
        ciudad: 'Santiago',
        region: 'Región Metropolitana',
        pais: 'Chile'
      }).subscribe({ error: e => console.warn('Auditoría conciliación no registrada:', e) });
    } catch (e) {
      console.warn('Auditoría conciliación no registrada:', e);
    }
  }

  private obtenerGeolocalizacion(): Promise<{ lat: number; lon: number; precision: string }> {
    const defecto = { lat: -33.4489, lon: -70.6693, precision: 'default' };
    return new Promise(resolve => {
      if (!navigator.geolocation) { resolve(defecto); return; }
      const t = setTimeout(() => resolve(defecto), 10000);
      navigator.geolocation.getCurrentPosition(
        p => { clearTimeout(t); resolve({ lat: p.coords.latitude, lon: p.coords.longitude, precision: p.coords.accuracy < 100 ? 'gps-high' : 'gps-medium' }); },
        () => { clearTimeout(t); resolve(defecto); },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    });
  }
}
