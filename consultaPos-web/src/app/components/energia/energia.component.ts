import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { Subscription } from 'rxjs';
import { Color, ScaleType } from '@swimlane/ngx-charts';
import { ApiService } from '../../service/api.service';

/** Un medidor tal como lo entrega energia-colector (/api/energia/actual) */
interface Medidor {
  id: string;
  nombre: string;
  online: boolean;
  ultimo_ts: number | null;
  potencia: number | null;
  voltaje: number | null;
  corriente: number | null;
  factor: number | null;
  total_kwh: number | null;
  hoy_kwh: number;
  ayer_kwh: number | null;
  color?: string;
}
interface Ref { id: string; nombre: string; }
interface PuntoBarra { name: string; value: number; }
interface GrupoBarras { name: string; series: PuntoBarra[]; }
interface SerieLinea { name: string; series: { name: Date; value: number }[]; }
interface FilaMes { id: string; nombre: string; color: string; kwh: number; pct: number; promedio: number; }

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const COLORES = ['#4f46e5', '#0ea5e9', '#f97316', '#10b981', '#a855f7', '#e11d48', '#eab308', '#14b8a6'];
const RANGO_KEY = 'energia-rango-horas';
const REFRESCO_MS = 60_000;           // la página relee la API cada minuto (los medidores publican cada 1-5 min)

/**
 * Energía: consumo de los medidores Tasmota de Laja.
 * Los medidores publican por MQTT a energia-colector (nodo4), que guarda el histórico y entrega esta API.
 * Antes: iframe del Grafana de "vending" (se perdió). Documentación: tasmota-grafana/memoria.md
 */
@Component({
  selector: 'app-energia',
  templateUrl: './energia.component.html',
  styleUrls: ['../../shared/estilos/ui-base.css', './energia.component.css']
})
export class EnergiaComponent implements OnInit, OnDestroy {

  readonly rangos = [{ horas: 6, texto: '6 h' }, { horas: 24, texto: '24 h' }, { horas: 48, texto: '48 h' }, { horas: 168, texto: '7 días' }];
  rangoHoras = this.leerRango();

  // Estado actual
  medidores: Medidor[] = [];
  tarifa: number | null = null;
  generado: Date | null = null;
  cargandoActual = false;
  errorActual = '';

  // Potencia en el tiempo
  serie: SerieLinea[] = [];
  cargandoSerie = false;
  errorSerie = '';

  // Mes seleccionado: kWh por día
  mes = this.primerDia(new Date());
  diario: GrupoBarras[] = [];
  filasMes: FilaMes[] = [];
  totalMes = 0;
  diasConDatos = 0;
  cargandoDiario = false;
  errorDiario = '';

  // Últimos 12 meses
  mensual: GrupoBarras[] = [];
  cargandoMensual = false;
  errorMensual = '';

  // Colores por medidor (campos, no getters: ngx-charts redibuja si cambia la referencia)
  esquema: Color = { name: 'energia', selectable: true, group: ScaleType.Ordinal, domain: COLORES };
  coloresSeries: { name: string; value: string }[] = [];
  private colorPorId = new Map<string, string>();

  pantallaAngosta = window.matchMedia('(max-width: 720px)').matches;
  private temporizador: any;
  private subs = new Subscription();

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.cargarTodo();
    this.temporizador = setInterval(() => {
      if (document.hidden) { return; }
      this.cargarActual();
      if (this.rangoHoras <= 48) { this.cargarSerie(); }
      if (this.esMesActual) { this.cargarDiario(); }
    }, REFRESCO_MS);
  }

  ngOnDestroy(): void {
    clearInterval(this.temporizador);
    this.subs.unsubscribe();
  }

  @HostListener('window:resize')
  onResize(): void { this.pantallaAngosta = window.matchMedia('(max-width: 720px)').matches; }

  refrescar(): void { this.cargarTodo(); }

  private cargarTodo(): void {
    this.cargarActual();
    this.cargarSerie();
    this.cargarDiario();
    this.cargarMensual();
  }

  // ---------- Carga de datos ----------
  private cargarActual(): void {
    this.cargandoActual = !this.medidores.length;
    this.subs.add(this.api.getEnergiaActual().subscribe({
      next: r => {
        this.tarifa = r?.tarifa_kwh || null;
        this.generado = new Date((r?.generado || Date.now() / 1000) * 1000);
        this.medidores = (r?.medidores || []).map((m: Medidor) => ({ ...m, color: this.color(m.id) }));
        this.actualizarColores(this.medidores);
        this.errorActual = '';
        this.cargandoActual = false;
      },
      error: e => {
        this.errorActual = this.textoError(e, 'No se pudo leer el estado de los medidores.');
        this.cargandoActual = false;
      }
    }));
  }

  private cargarSerie(): void {
    this.cargandoSerie = !this.serie.length;
    this.subs.add(this.api.getEnergiaSerie(this.rangoHoras).subscribe({
      next: r => {
        const series: any[] = r?.series || [];
        this.actualizarColores(series.map(s => ({ id: s.id, nombre: s.nombre })));
        this.serie = series.map(s => ({
          name: s.nombre,
          series: (s.puntos || []).map((p: any) => ({ name: new Date(p.ts * 1000), value: p.w }))
        }));
        this.errorSerie = '';
        this.cargandoSerie = false;
      },
      error: e => {
        this.errorSerie = this.textoError(e, 'No se pudo leer la potencia.');
        this.cargandoSerie = false;
      }
    }));
  }

  private cargarDiario(): void {
    const mes = this.claveMes(this.mes);
    this.cargandoDiario = true;
    this.subs.add(this.api.getEnergiaDiario(mes).subscribe({
      next: r => {
        if (mes !== this.claveMes(this.mes)) { return; }   // llegó tarde: el usuario cambió de mes
        const refs: Ref[] = r?.medidores || [];
        this.actualizarColores(refs);
        const porDia = new Map<string, Record<string, number>>((r?.dias || []).map((d: any) => [d.fecha, d.kwh]));
        const ultimoDia = this.esMesActual ? new Date().getDate() : this.diasDelMes(this.mes);
        const grupos: GrupoBarras[] = [];
        const totales = new Map<string, number>();
        let dias = 0;
        for (let d = 1; d <= ultimoDia; d++) {
          const fecha = `${mes}-${String(d).padStart(2, '0')}`;
          const kwh = porDia.get(fecha) || {};
          if (Object.keys(kwh).length) { dias++; }
          grupos.push({
            name: String(d),
            series: refs.map(m => {
              const v = this.redondear(kwh[m.id] || 0, 3);
              totales.set(m.id, (totales.get(m.id) || 0) + v);
              return { name: m.nombre, value: v };
            })
          });
        }
        this.diario = dias ? grupos : [];
        this.diasConDatos = dias;
        this.totalMes = [...totales.values()].reduce((a, b) => a + b, 0);
        this.filasMes = refs.map(m => {
          const kwh = totales.get(m.id) || 0;
          return { id: m.id, nombre: m.nombre, color: this.color(m.id), kwh,
                   pct: this.totalMes ? kwh * 100 / this.totalMes : 0, promedio: dias ? kwh / dias : 0 };
        }).sort((a, b) => b.kwh - a.kwh);
        this.errorDiario = '';
        this.cargandoDiario = false;
      },
      error: e => {
        this.errorDiario = this.textoError(e, 'No se pudo leer el consumo por día.');
        this.cargandoDiario = false;
      }
    }));
  }

  private cargarMensual(): void {
    const hasta = this.primerDia(new Date());
    const desde = new Date(hasta.getFullYear(), hasta.getMonth() - 11, 1);
    this.cargandoMensual = true;
    this.subs.add(this.api.getEnergiaMensual(this.claveMes(desde), this.claveMes(hasta)).subscribe({
      next: r => {
        const refs: Ref[] = r?.medidores || [];
        this.actualizarColores(refs);
        const porMes = new Map<string, Record<string, number>>((r?.meses || []).map((m: any) => [m.mes, m.kwh]));
        const grupos: GrupoBarras[] = [];
        for (let i = 0; i < 12; i++) {
          const d = new Date(desde.getFullYear(), desde.getMonth() + i, 1);
          const kwh = porMes.get(this.claveMes(d)) || {};
          grupos.push({ name: this.etiquetaMes(d), series: refs.map(m => ({ name: m.nombre, value: this.redondear(kwh[m.id] || 0, 2) })) });
        }
        this.mensual = porMes.size ? grupos : [];
        this.errorMensual = '';
        this.cargandoMensual = false;
      },
      error: e => {
        this.errorMensual = this.textoError(e, 'No se pudo leer el consumo mensual.');
        this.cargandoMensual = false;
      }
    }));
  }

  // ---------- Acciones ----------
  cambiarRango(horas: number): void {
    if (horas === this.rangoHoras) { return; }
    this.rangoHoras = horas;
    try { localStorage.setItem(RANGO_KEY, String(horas)); } catch { /* sin almacenamiento */ }
    this.serie = [];
    this.cargarSerie();
  }

  cambiarMes(delta: number): void {
    const n = new Date(this.mes.getFullYear(), this.mes.getMonth() + delta, 1);
    if (n > this.primerDia(new Date())) { return; }
    this.mes = n;
    this.diario = [];
    this.cargarDiario();
  }

  irHoy(): void {
    this.mes = this.primerDia(new Date());
    this.cargarDiario();
  }

  seleccionarMesDelGrafico(evento: any): void {
    const etiqueta = evento?.series ?? evento?.name;
    for (let i = 0; i < 12; i++) {
      const d = new Date(new Date().getFullYear(), new Date().getMonth() - i, 1);
      if (this.etiquetaMes(d) === etiqueta) { this.mes = d; this.cargarDiario(); return; }
    }
  }

  // ---------- Valores derivados (se leen en la plantilla) ----------
  get conDatos(): Medidor[] { return this.medidores.filter(m => m.online); }
  get potenciaTotal(): number { return this.conDatos.reduce((a, m) => a + (m.potencia || 0), 0); }
  get hoyTotal(): number { return this.medidores.reduce((a, m) => a + (m.hoy_kwh || 0), 0); }
  get ayerTotal(): number | null {
    const v = this.medidores.filter(m => m.ayer_kwh !== null);
    return v.length ? v.reduce((a, m) => a + (m.ayer_kwh || 0), 0) : null;
  }
  get potenciaMaxima(): number { return Math.max(1, ...this.medidores.map(m => m.potencia || 0)); }
  get mayorConsumoHoy(): Medidor | null {
    return this.medidores.reduce<Medidor | null>((a, m) => (!a || m.hoy_kwh > a.hoy_kwh ? m : a), null);
  }
  get esMesActual(): boolean { return this.claveMes(this.mes) === this.claveMes(new Date()); }
  get nombreMes(): string { return `${MESES[this.mes.getMonth()]} ${this.mes.getFullYear()}`; }
  get promedioDiario(): number { return this.diasConDatos ? this.totalMes / this.diasConDatos : 0; }
  /** Solo con 3 o más días registrados: con menos (p. ej. un día parcial) la proyección engaña */
  get hayProyeccion(): boolean { return this.esMesActual && this.diasConDatos >= 3; }
  get proyeccionMes(): number { return this.promedioDiario * this.diasDelMes(this.mes); }

  // ---------- Formatos (puntos de miles, coma decimal) ----------
  numero(v: number | null | undefined, decimales = 0): string {
    if (v === null || v === undefined || isNaN(Number(v))) { return '—'; }
    const [ent, dec] = Math.abs(Number(v)).toFixed(decimales).split('.');
    return (Number(v) < 0 ? '-' : '') + ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (dec ? ',' + dec : '');
  }
  kwh(v: number | null | undefined): string {
    const n = Number(v) || 0;
    return `${this.numero(n, n >= 100 ? 0 : n >= 10 ? 1 : 2)} kWh`;
  }
  watts(v: number | null | undefined): string {
    if (v === null || v === undefined) { return '—'; }
    return v >= 10_000 ? `${this.numero(v / 1000, 1)} kW` : `${this.numero(v)} W`;
  }
  monto(v: number): string { return '$' + this.numero(Math.round(v)); }

  hace(ts: number | null): string {
    if (!ts) { return 'sin datos'; }
    const s = Math.max(0, Math.round(Date.now() / 1000 - ts));
    if (s < 60) { return `hace ${s} s`; }
    if (s < 3600) { return `hace ${Math.round(s / 60)} min`; }
    if (s < 86400) { return `hace ${Math.round(s / 3600)} h`; }
    return `hace ${Math.round(s / 86400)} días`;
  }

  /** '26-dic-2026 21:15:30' */
  fechaHora(d: Date | null): string {
    if (!d) { return ''; }
    const p = (n: number) => String(n).padStart(2, '0');
    return `${p(d.getDate())}-${MESES_CORTOS[d.getMonth()]}-${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  readonly fmtKwhBarra = (v: any): string => {
    const n = Number(v) || 0;
    if (!n) { return ''; }
    return this.numero(n, n >= 100 ? 0 : n >= 10 ? 1 : 2);
  };
  /** Eje en kWh: los decimales justos para no repetir valores (0,05 · 0,1 · 0,15 …) */
  readonly fmtEjeKwh = (v: any): string => {
    const n = Number(v);
    const d = Number.isInteger(n) ? 0 : Number.isInteger(Math.round(n * 1000) / 100) ? 1 : 2;
    return this.numero(n, d);
  };
  readonly fmtEjeW = (v: any): string => {
    const n = Number(v);
    return n >= 1000 ? `${this.numero(n / 1000, n % 1000 ? 1 : 0)} kW` : `${this.numero(n)} W`;
  };
  readonly fmtEjeHora = (v: any): string => {
    const d = v instanceof Date ? v : new Date(v);
    const p = (n: number) => String(n).padStart(2, '0');
    const hora = `${p(d.getHours())}:${p(d.getMinutes())}`;
    return this.rangoHoras > 24 ? `${p(d.getDate())}-${MESES_CORTOS[d.getMonth()]} ${hora}` : hora;
  };

  totalDelGrupo(series: PuntoBarra[] | undefined): number { return (series || []).reduce((a, s) => a + s.value, 0); }
  trackId(_: number, m: { id: string }): string { return m.id; }

  // ---------- Utilidades ----------
  private color(id: string): string {
    if (!this.colorPorId.has(id)) { this.colorPorId.set(id, COLORES[this.colorPorId.size % COLORES.length]); }
    return this.colorPorId.get(id)!;
  }

  /** Mismo color por medidor en todos los gráficos (ngx-charts los identifica por nombre) */
  private actualizarColores(refs: { id: string; nombre: string }[]): void {
    let cambio = false;
    const actual = new Map(this.coloresSeries.map(c => [c.name, c.value]));
    for (const r of refs) {
      const c = this.color(r.id);
      if (actual.get(r.nombre) !== c) { actual.set(r.nombre, c); cambio = true; }
    }
    if (cambio) { this.coloresSeries = [...actual].map(([name, value]) => ({ name, value })); }
  }

  private textoError(e: any, defecto: string): string {
    if (e?.status === 503 || e?.status === 502 || e?.status === 504) { return 'El servicio de energía no está disponible en este momento.'; }
    return defecto;
  }

  private leerRango(): number {
    try {
      const v = Number(localStorage.getItem(RANGO_KEY));
      return [6, 24, 48, 168].includes(v) ? v : 24;
    } catch { return 24; }
  }

  private redondear(v: number, d: number): number { const f = 10 ** d; return Math.round(v * f) / f; }
  private primerDia(d: Date): Date { return new Date(d.getFullYear(), d.getMonth(), 1); }
  private claveMes(d: Date): string { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
  private diasDelMes(d: Date): number { return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); }
  private etiquetaMes(d: Date): string { return `${MESES_CORTOS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`; }
}
