import { Component } from '@angular/core';
import { ApiService } from '../service/api.service';
import { DatePipe } from '@angular/common';
import { Color, ScaleType } from '@swimlane/ngx-charts';
import {FormGroup,FormControl,Validators,FormArray} from '@angular/forms';
import {MatToolbarModule} from '@angular/material/toolbar';
import * as XLSX from 'xlsx';
import { Router } from '@angular/router';
import { environment } from '../../environments/environment';
import { trigger, transition, style, animate } from '@angular/animations';
import { VERSION } from '../../environments/version';
import { forkJoin, Observable, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';

type FiltroPago = 'TODOS' | 'EFECTIVO' | 'TARJETA' | 'TRANSFERENCIA';
type FiltroBoleta = 'TODAS' | 'EMITIDAS' | 'PENDIENTES';
type TabGrafico = 'dia' | 'anual' | 'anios' | 'productos' | 'distribucion' | 'producto-dia';

/** Fila del análisis por año */
interface FilaAnio {
  anio: number;
  total: number;
  mesesConVentas: number;      // meses cerrados con ventas
  promedioMensual: number;     // total de meses cerrados con ventas / mesesConVentas
  enCurso: boolean;
  variacion: number | null;    // vs año anterior, solo meses con ventas en ambos años
  periodoVariacion: string;    // 'sep–nov', '4 meses comparables', ''
}

/** Fila del análisis por mes: total del año elegido y del anterior (null = no se pudo cargar) */
interface FilaMes {
  mes: number;          // 0-11
  nombre: string;       // 'Ene'
  actual: number | null;
  anterior: number | null;
  enCurso: boolean;     // mes actual del año actual: su total todavía crece
}

// Interfaz para Toast
interface Toast {
  id: number;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  message: string;
}

@Component({
  selector: 'app-home',
  templateUrl: './home.component.html',
  styleUrls: ['./home.component.css'],
  animations: [
    trigger('slideIn', [
      transition(':enter', [
        style({ transform: 'translateX(100%)', opacity: 0 }),
        animate('300ms ease-out', style({ transform: 'translateX(0)', opacity: 1 }))
      ]),
      transition(':leave', [
        animate('300ms ease-in', style({ transform: 'translateX(100%)', opacity: 0 }))
      ])
    ])
  ]
})
export class HomeComponent {

  // Versión de la app (generada en cada build)
  readonly appVersion = VERSION;

  // Estado de la interfaz renovada
  mostrarPassword = false;
  wsConectado = false;
  ultimaActualizacion: Date | null = null;
  anioActual = new Date().getFullYear();
  tabGrafico: TabGrafico = 'dia';
  readonly tabsGrafico: { id: TabGrafico; icono: string; texto: string }[] = [
    { id: 'dia', icono: 'bar_chart', texto: 'Ventas por día' },
    { id: 'anual', icono: 'calendar_view_month', texto: 'Ventas por mes' },
    { id: 'anios', icono: 'leaderboard', texto: 'Ventas por año' },
    { id: 'productos', icono: 'inventory_2', texto: 'Productos del mes' },
    { id: 'distribucion', icono: 'donut_large', texto: 'Distribución' },
    { id: 'producto-dia', icono: 'query_stats', texto: 'Producto día a día' }
  ];

  // Filtros, búsqueda y orden de la tabla del día
  busqueda = '';
  filtroPago: FiltroPago = 'TODOS';
  filtroBoleta: FiltroBoleta = 'TODAS';
  ordenCampo = '';
  ordenDir: 1 | -1 = 1;
  ventasFiltradas: any[] = [];
  readonly filtrosPago: FiltroPago[] = ['TODOS', 'EFECTIVO', 'TARJETA', 'TRANSFERENCIA'];

  // Propiedades de autenticación
  isAuthenticated: boolean = false;
  username: string = '';
  password: string = '';
  loginError: string = '';

  // Credenciales válidas
  private readonly validUsername = 'hp';
  private readonly validPassword = 'hp';
  private readonly authCookieName = 'consultaPos_auth';

  // Propiedades para notificaciones WebSocket
  private socket: WebSocket | null = null;
  showNotification: boolean = false;
  notificationData: any = null;
  private notificationTimeout: any = null;
  private audioPreparado: boolean = false;
  showAudioHint: boolean = true; // Mostrar hint de interacción
  private sonidoReproduciendose: boolean = false; // Control para evitar sonidos múltiples

  // Propiedades para sistema de Toasts
  toasts: Toast[] = [];
  private toastIdCounter: number = 0;

  // Propiedades para Modal de Confirmación
  showConfirmModal: boolean = false;
  confirmModalData: any = null;
  private confirmCallback: (() => void) | null = null;

  // Propiedades para Modal de Edición
  showEditModal: boolean = false;
  ventaEditando: any = null;
  guardando: boolean = false;

  dataProductos : any[] = [];
  dataventas : any[] = [];
  dataestadistica: any[] = [];
  dataconsultaventas: any[] = [];
  dataestadisticaVentasProd: any[] = []; // Ventas MENSUALES por producto (totales)
  dataestadisticaVentasDiariaProd: any[] = []; // Ventas DIARIAS de un producto específico
  dataestadisticaProd: any[] = [];

  // Propiedades para totales
  totalMonto: number = 0;
  totalTarjeta: number = 0;
  totalVentasMes: number = 0; // Total de ventas del mes actual
  totalEfectivoMes: number = 0; // Total efectivo del mes
  totalTarjetaMes: number = 0; // Total tarjeta del mes

  // Producto seleccionado para gráfico diario
  productoSeleccionado: string = '';

  // Propiedades adicionales para gráficos
  label: string = 'Porcentaje';
  animations: boolean = true;
  y_etiquetaVtaDiariaCant: string = 'Cantidad';
  showXAxisLabelVMP: string = 'Productos';

  nombreMesActual = "";
  nombreMesAnterior = "";
  nombreMesSiguiente = "";
  MesActual= "";
  fecha = new Date();
  changed : any;
  ChangedFormat: any;
  ChangedFormat2: any;
  MesActualFormat: any;
  mesActualparaProductos:any;

  // Propiedades para los gráficos
  view: any = undefined; // undefined hace que el gráfico sea responsive
  viewPie: any = undefined; // responsive: toma el tamaño del contenedor
  showXAxis = true;
  showYAxis = true;
  gradient = false;
  showLegend = true;
  showXAxisLabel = true;
  xAxisLabel = 'Días';
  showYAxisLabel = true;
  yAxisLabel = 'Importe';
  showDataLabel = true;
  xAxisLabelVMP='Productos';

  colorSchemeBar: Color = {
    name: 'customScheme',
    selectable: true,
    group: ScaleType.Ordinal,
    domain: ['#4f46e5', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#14b8a6', '#ec4899']
  };

  // Color base de las series temporales (días del mes); cada barra lo reemplaza con customColors
  colorSchemeDia: Color = {
    name: 'diaScheme',
    selectable: true,
    group: ScaleType.Ordinal,
    domain: ['#4f46e5']
  };

  // ---- Color por rendimiento: cada día se compara con el promedio de los días con ventas del mes ----
  // 0,5× el promedio o menos = rojo · 1× = amarillo · 1,5× o más = verde. 5 tonos para que los
  // intermedios no queden opacos (rojo→verde directo en RGB pasa por oliva).
  private static readonly ESCALA_RENDIMIENTO: [number, number, number][] = [
    [220, 38, 38],   // rojo     #dc2626
    [249, 115, 22],  // naranjo  #f97316
    [234, 179, 8],   // amarillo #eab308
    [132, 204, 22],  // lima     #84cc16
    [22, 163, 74]    // verde    #16a34a
  ];
  /** Día de hoy, aún en curso: no se compara (su total todavía crece) ni cuenta para el promedio */
  static readonly COLOR_EN_CURSO = '#94a3b8';
  diaEnCurso: number | null = null;
  promedioDia = 0;
  coloresDia: { name: string; value: string }[] = [];
  promedioProductoDia = 0;
  coloresProductoDia: { name: string; value: string }[] = [];

  // ---- Análisis por mes: 12 meses del año elegido, opcionalmente contra el año anterior ----
  private static readonly MESES_GRAFICO = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  readonly COLOR_ANIO_ANTERIOR = '#38bdf8';   // celeste: año anterior
  readonly COLOR_ANIO_ACTUAL = '#1d4ed8';     // azul intenso: año elegido
  anioAnalisis = new Date().getFullYear();
  compararAnioAnterior = true;
  cargandoAnual = false;
  errorAnual = '';
  filasMes: FilaMes[] = [];
  datosAnual: any[] = [];          // sin comparar: [{ name: 'Ene', value }]
  datosAnualComparado: any[] = []; // comparando: [{ name: 'Ene', series: [{ name: '2025', value }, { name: '2026', value }] }]
  coloresAnual: { name: string; value: string }[] = [];
  promedioMesAnual = 0;
  // Campo (no getter): ngx-charts re-dibuja si recibe un arreglo nuevo en cada detección de cambios
  coloresAnualComparado: { name: string; value: string }[] = [];
  /** Totales mensuales ya cargados por año (los años cerrados no cambian; el año en curso se recarga) */
  private cacheTotalesAnio = new Map<number, (number | null)[]>();
  /** Los años cerrados además se guardan en una cookie por año (sobreviven a recargar la página) */
  private static readonly COOKIE_TOTALES_ANIO = 'cpos_ventas_anio_';
  private static readonly COOKIE_TOTALES_VERSION = 'v1';

  // ---- Análisis por año: un total por año con ventas, comparado contra los demás ----
  private static readonly ANIOS_MAXIMOS = 10;   // tope de la búsqueda hacia atrás
  private static readonly AZULES_ANIOS = ['#bae6fd', '#7dd3fc', '#38bdf8', '#0ea5e9', '#0369a1', '#1d4ed8'];
  cargandoAnios = false;
  errorAnios = '';
  filasAnio: FilaAnio[] = [];
  datosAnios: any[] = [];
  datosAniosPromedio: any[] = [];
  vistaAnios: 'total' | 'promedio' = 'total';
  coloresAnios: { name: string; value: string }[] = [];

  constructor(private api: ApiService, private router: Router) {
    // Verificar autenticación al cargar
    this.checkAuthenticationStatus();
  }

  ngOnInit(): void {
    if (this.isAuthenticated) {
      this.loadDashboardData();
      this.conectarWebSocket();
      this.prepararAudio();
    }
  }

  ngOnDestroy(): void {
    document.body.style.overflow = '';
    this.desconectarWebSocket();
  }

  // Método para verificar el estado de autenticación
  checkAuthenticationStatus(): void {
    const authCookie = this.getCookie(this.authCookieName);
    this.isAuthenticated = authCookie === 'authenticated';
  }

  // Método para cargar datos del dashboard
  loadDashboardData(): void {
    this.getProductos();
    this.getVentas();
    this.getVentasEstadistica();
    this.getVentasDia();
    this.getVentasEstadisticaProductos();

    // Registrar auditoría de consulta del home
    this.registrarAuditoriaConsultaHome();
  }

  // Método para registrar auditoría de consulta del home
  async registrarAuditoriaConsultaHome(): Promise<void> {
    try {
      // Obtener geolocalización
      const geoData = await this.obtenerGeolocalizacion();

      // Preparar datos de auditoría
      const auditoria = {
        hostorigen: geoData.query || 'localhost',
        modulo: '/home',
        accionrealizada: 'Consulta Home',
        usuario: this.username || 'hp',
        detalles: `Acceso al dashboard principal | Precisión: ${geoData.precision} | ISP: ${geoData.isp} | Ciudad: ${geoData.city}`,
        dataprocesada: JSON.stringify({
          fecha_acceso: new Date().toISOString(),
          url: window.location.href,
          geolocalizacion: {
            precision: geoData.precision,
            accuracy: geoData.accuracy,
            address: geoData.address,
            road: geoData.road,
            neighbourhood: geoData.neighbourhood,
            postcode: geoData.postcode,
            isp: geoData.isp,
            timezone: geoData.timezone,
            userAgent: geoData.userAgent,
            platform: geoData.platform,
            timestamp: geoData.timestamp
          }
        }),
        latitud: geoData.lat || 0,
        longitud: geoData.lon || 0,
        ciudad: geoData.city || 'Desconocida',
        region: geoData.regionName || 'Desconocida',
        pais: geoData.country || 'Chile'
      };

      // Registrar auditoría de forma asíncrona (no bloquear la carga del dashboard)
      this.api.registrarAuditoria(auditoria).subscribe(
        () => {
          console.log('✅ Auditoría de consulta home registrada');
        },
        (error) => {
          console.warn('⚠️ No se pudo registrar auditoría de consulta home:', error);
        }
      );

    } catch (error) {
      console.error('❌ Error al registrar auditoría de consulta home:', error);
    }
  }

  // Método de login
  login(): void {
    this.loginError = '';

    if (this.username === this.validUsername && this.password === this.validPassword) {
      this.isAuthenticated = true;
      this.setCookie(this.authCookieName, 'authenticated', 30); // Cookie válida por 30 días
      this.loadDashboardData();
      this.username = '';
      this.password = '';
    } else {
      this.loginError = 'Usuario o contraseña incorrectos';
      this.password = ''; // Limpiar solo la contraseña
    }
  }

  // Método de logout
  logout(): void {
    this.isAuthenticated = false;
    this.deleteCookie(this.authCookieName);
    this.username = '';
    this.password = '';
    this.loginError = '';
  }

  // Utilidades para cookies
  setCookie(name: string, value: string, days: number): void {
    const expires = new Date();
    expires.setTime(expires.getTime() + (days * 24 * 60 * 60 * 1000));
    document.cookie = `${name}=${value};expires=${expires.toUTCString()};path=/`;
  }

  getCookie(name: string): string {
    const nameEQ = name + "=";
    const ca = document.cookie.split(';');
    for (let i = 0; i < ca.length; i++) {
      let c = ca[i];
      while (c.charAt(0) == ' ') c = c.substring(1, c.length);
      if (c.indexOf(nameEQ) == 0) return c.substring(nameEQ.length, c.length);
    }
    return '';
  }

  deleteCookie(name: string): void {
    document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;`;
  }

  // ========== MÉTODOS PARA WEBSOCKET Y NOTIFICACIONES ==========

  conectarWebSocket(): void {
    // Usar URL del environment según el ambiente (dev o prod)
    let wsUrl = environment.notificacionesWsUrl;

    // Si la URL es relativa (comienza con /), construir URL completa
    if (wsUrl.startsWith('/')) {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      // Usar host completo (incluye puerto si existe) para evitar mixed-port blocking
      const host = window.location.host; // hostname:port
      wsUrl = `${protocol}//${host}${wsUrl}`;
    }

    console.log('Conectando a WebSocket:', wsUrl);
    console.log('Environment:', environment.production ? 'Producción' : 'Desarrollo');

    try {
      this.socket = new WebSocket(wsUrl);

      this.socket.onopen = (event) => {
        this.wsConectado = true;
        console.log('✅ WebSocket conectado exitosamente');
      };

      this.socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          console.log('📊 Mensaje recibido del WebSocket:', data);
          console.log('Tipo de mensaje:', data.tipo);

          if (data.tipo === 'ventas') {
            console.log('🎯 Es un mensaje de ventas, llamando a mostrarNotificacion...');
            this.mostrarNotificacion(data);
          } else {
            console.log('ℹ️ Mensaje ignorado, tipo:', data.tipo);
          }
        } catch (e) {
          console.error('Error al procesar mensaje:', e);
        }
      };

      this.socket.onerror = (error) => {
        console.error('❌ Error en WebSocket:', error);
      };

      this.socket.onclose = (event) => {
        console.log('⚫ WebSocket desconectado');
        this.wsConectado = false;
        this.socket = null;
        // Intentar reconectar después de 5 segundos
        setTimeout(() => {
          if (this.isAuthenticated) {
            console.log('Intentando reconectar...');
            this.conectarWebSocket();
          }
        }, 5000);
      };

    } catch (error) {
      console.error('Error al crear WebSocket:', error);
    }
  }

  desconectarWebSocket(): void {
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
  }

  mostrarNotificacion(data: any): void {
    console.log('📢 mostrarNotificacion llamado con:', data);

    // Guardar datos de la notificación
    this.notificationData = {
      hora: new Date().toLocaleTimeString('es-CL'),
      totalTransacciones: data.total_transacciones || 0,
      montoTotal: data.total_monto || 0
    };

    console.log('📊 notificationData:', this.notificationData);

    // Reproducir sonido
    this.reproducirSonido();

    // Mostrar notificación
    this.showNotification = true;
    console.log('✅ showNotification establecido a:', this.showNotification);

    // Limpiar timeout anterior si existe
    if (this.notificationTimeout) {
      clearTimeout(this.notificationTimeout);
    }

    // Ocultar después de 5 segundos
    this.notificationTimeout = setTimeout(() => {
      this.showNotification = false;
      this.notificationData = null;
      console.log('⏱️ Notificación ocultada por timeout');
    }, 5000);

    // Recargar datos del dashboard
    this.getVentasEstadistica();
    this.getVentasDia();
  }

  reproducirSonido(): void {
    // Evitar reproducir si ya hay un sonido reproduciéndose
    if (this.sonidoReproduciendose) {
      console.log('🔇 Sonido ya reproduciéndose, ignorando...');
      return;
    }

    try {
      this.sonidoReproduciendose = true;

      // Agregar timestamp para evitar caché del navegador
      const timestamp = new Date().getTime();
      const audio = new Audio(`assets/notification-bell.mp3?t=${timestamp}`);
      audio.volume = 0.5; // Volumen al 50%

      console.log('🔊 Intentando reproducir sonido...');

      // Resetear el flag cuando termine el sonido
      audio.onended = () => {
        this.sonidoReproduciendose = false;
        console.log('✅ Sonido finalizado');
      };

      audio.play()
        .then(() => {
          console.log('✅ Sonido reproducido exitosamente');
          // Por si acaso el evento onended no se dispara, resetear después de 2 segundos
          setTimeout(() => {
            this.sonidoReproduciendose = false;
          }, 2000);
        })
        .catch(error => {
          this.sonidoReproduciendose = false; // Resetear si falla
          console.warn('⚠️ No se pudo reproducir el sonido:', error);
          console.log('Esto puede ser normal si el usuario no ha interactuado con la página aún');
        });
    } catch (error) {
      this.sonidoReproduciendose = false; // Resetear si hay error
      console.error('❌ Error al crear el objeto Audio:', error);
    }
  }

  // Preparar audio para evitar problemas con políticas de autoplay
  prepararAudio(): void {
    if (!this.audioPreparado) {
      try {
        // Crear un audio silencioso
        const silentAudio = new Audio();
        silentAudio.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
        silentAudio.volume = 0.01;

        // Función para habilitar audio con cualquier interacción
        const habilitarAudio = () => {
          if (!this.audioPreparado) {
            silentAudio.play().then(() => {
              this.audioPreparado = true;
              this.showAudioHint = false; // Ocultar el hint
              console.log('✅ Audio habilitado - las notificaciones sonarán');
              // Remover listeners después de habilitar
              document.removeEventListener('click', habilitarAudio);
              document.removeEventListener('keydown', habilitarAudio);
              document.removeEventListener('touchstart', habilitarAudio);
            }).catch((error) => {
              console.log('⚠️ Aún esperando interacción del usuario:', error.message);
            });
          }
        };

        // Agregar múltiples eventos para capturar la primera interacción
        document.addEventListener('click', habilitarAudio, { once: false });
        document.addEventListener('keydown', habilitarAudio, { once: false });
        document.addEventListener('touchstart', habilitarAudio, { once: false });

        console.log('🔊 Sistema de audio listo - haz clic en la página para habilitar sonidos');

      } catch (error) {
        console.log('No se pudo preparar el audio:', error);
      }
    }
  }

  // ========== FIN MÉTODOS WEBSOCKET ==========

  // Método para validar datos del gráfico
  validateChartData(data: any[]): any[] {
    return data.map(item => ({
      name: item.namedia || item.name || 'Sin nombre',
      value: typeof item.value === 'string' ? parseFloat(item.value) || 0 : item.value || 0
    }));
  }

  /** ¿La barra es el día de hoy? Los nombres vienen como "Martes 8" */
  esDiaEnCurso(nombre: string): boolean {
    return this.diaEnCurso !== null && Number(String(nombre).trim().split(' ').pop()) === this.diaEnCurso;
  }

  /**
   * Promedio de los días con ventas, sin el día en curso: su total todavía crece y bajaría el
   * promedio durante el día. Hoy sí se colorea, comparado contra este promedio (los días en 0 no cuentan).
   */
  promedioPositivo(data: any[]): number {
    const valores = (data || []).filter((d: any) => !this.esDiaEnCurso(d.name))
      .map((d: any) => Number(d.value) || 0).filter(v => v > 0);
    return valores.length ? valores.reduce((a, b) => a + b, 0) / valores.length : 0;
  }

  /** Color de una barra según su relación con el promedio: rojo (≤0,5×) → ámbar (1×) → verde (≥1,5×) */
  colorRendimiento(valor: number, promedio: number): string {
    if (!promedio) { return HomeComponent.COLOR_EN_CURSO; }
    const t = Math.min(1, Math.max(0, valor / promedio - 0.5));   // 0,5× → 0 · 1× → 0,5 · 1,5× → 1
    const escala = HomeComponent.ESCALA_RENDIMIENTO;
    const tramo = Math.min(escala.length - 2, Math.floor(t * (escala.length - 1)));
    const f = t * (escala.length - 1) - tramo;
    const desde = escala[tramo], hasta = escala[tramo + 1];
    const rgb = desde.map((c, i) => Math.round(c + (hasta[i] - c) * f));
    return '#' + rgb.map(c => c.toString(16).padStart(2, '0')).join('');
  }

  /** Todas las barras, incluida la de hoy (con lo vendido hasta el momento de la consulta) */
  coloresPorRendimiento(data: any[], promedio: number): { name: string; value: string }[] {
    return (data || []).map((d: any) => ({ name: d.name, value: this.colorRendimiento(Number(d.value) || 0, promedio) }));
  }

  /** Texto del tooltip: "+23% sobre el promedio" / "-15% bajo el promedio" */
  textoVsPromedio(valor: any, promedio: number, nombre?: string): string {
    const hoy = nombre && this.esDiaEnCurso(nombre) ? ' (hoy)' : '';
    if (!promedio) { return hoy ? 'Hoy · día en curso' : ''; }
    const pct = Math.round((Number(valor) / promedio - 1) * 100);
    if (pct === 0) { return 'En el promedio' + hoy; }
    return (pct > 0 ? `+${pct}% sobre el promedio` : `${pct}% bajo el promedio`) + hoy;
  }

  getProductos(){
    this.api.getProductos().subscribe((data: any) => {
      this.dataProductos = data;
    });
  }

  getVentas(){
    this.api.getVentas().subscribe((data: any) => {
      this.dataventas = data;
    });
  }

  getVentasEstadistica(){
    // Enviar fecha completa (primer día del mes) para el SP
    this.MesActual = this.fecha.getFullYear()+"-"+(this.fecha.getMonth()+1).toString().padStart(2,'0')+"-01";
    this.nombreMesActual = this.obtenerNombreMes(this.fecha.getMonth());
    this.anioActual = this.fecha.getFullYear();
    this.MesActualFormat = this.MesActual;

    this.api.getVentasEstadistica(this.MesActual).subscribe((data: any) => {
      console.log('Datos recibidos de estadística:', data);
      this.dataestadistica = this.validateChartData(data);
      const hoy = new Date();
      this.diaEnCurso = this.fecha.getFullYear() === hoy.getFullYear() && this.fecha.getMonth() === hoy.getMonth()
        ? hoy.getDate() : null;
      this.promedioDia = this.promedioPositivo(this.dataestadistica);
      this.coloresDia = this.coloresPorRendimiento(this.dataestadistica, this.promedioDia);
      console.log('Datos validados para gráfico:', this.dataestadistica);
      this.calcularTotalVentasMes(); // Calcular total del mes
    });
  }

  getVentasDia(){
    this.changed = this.fecha.getFullYear()+"-"+(this.fecha.getMonth()+1).toString().padStart(2,'0')+"-"+this.fecha.getDate().toString().padStart(2,'0');
    this.ChangedFormat = this.changed;
    this.ChangedFormat2 = this.fecha.getDate().toString().padStart(2,'0');

    this.api.getVentasDia(this.changed).subscribe((data: any) => {
      this.dataconsultaventas = data || [];
      this.ultimaActualizacion = new Date();
      this.calcularTotales(); // Calcular totales después de recibir los datos
      this.aplicarFiltros();
      this.verificarBoletasEmitidas(); // Verificar estado de boletas
    });
  }

  // Método para verificar boletas emitidas
  async verificarBoletasEmitidas(): Promise<void> {
    if (!this.dataconsultaventas || this.dataconsultaventas.length === 0) {
      return;
    }

    // Crear un array de promesas para consultar todas las boletas en paralelo
    const promesas = this.dataconsultaventas.map(async (venta: any) => {
      if (!venta.idcorrelativo) {
        return;
      }

      try {
        // Consultar boletas específicas de esta venta
        const response: any = await this.api.obtenerBoletasPorVenta(venta.idcorrelativo).toPromise();

        // El microservicio retorna { success: true, boletas: [...], count: N }
        if (response && response.success && response.boletas && response.boletas.length > 0) {
          // Tomar la primera boleta (debería haber solo una por venta)
          const boleta = response.boletas[0];

          // Actualizar estado de la venta
          venta.trazastattransbk = 'EMITIDO';
          venta.numeroFolio = boleta.folio || boleta.numero_folio || 'N/A';
          venta.boletaEmitida = true;

          console.log(`Boleta encontrada para venta ${venta.idcorrelativo}: Folio ${venta.numeroFolio}`);
        }
      } catch (error: any) {
        // Si no hay boleta o hay error, simplemente no hacemos nada
        // La venta quedará como "Sin Emitir"
        if (error.status !== 404) {
          console.log(`No hay boleta para venta ${venta.idcorrelativo}`);
        }
      }
    });

    try {
      // Esperar a que todas las consultas terminen
      await Promise.all(promesas);
      this.aplicarFiltros(); // el estado de boleta puede afectar el filtro activo
      console.log('Verificación de boletas completada');
    } catch (error: any) {
      console.error('Error general al verificar boletas:', error);
    }
  }

  // Método para calcular totales de ventas del día
  calcularTotales(): void {
    this.totalMonto = 0;
    this.totalTarjeta = 0;

    if (this.dataconsultaventas && this.dataconsultaventas.length > 0) {
      this.dataconsultaventas.forEach((venta: any) => {
        const totalImporte = Number(venta.totalimporte) || 0;

        // Sumar al total general
        this.totalMonto += totalImporte;

        // Si es pago con tarjeta, sumar al total de tarjeta
        if (venta.tipopago === 'TARJETA' || venta.tipopago === 'Tarjeta' || venta.tipopago === 'tarjeta') {
          this.totalTarjeta += totalImporte;
        }
      });
    }

  }

  // Método para formatear montos con punto como separador de miles
  formatearMonto(valor: number): string {
    return Math.round(valor).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  // ---- Formato chileno para ngx-charts (por defecto usa toLocaleString del navegador: comas y decimales) ----
  /** Montos: punto como separador de miles, sin decimales */
  readonly fmtMonto = (valor: any): string => this.formatearMonto(Number(valor) || 0);

  /** Etiquetas abreviadas para barras angostas (24 barras): "951 mil", "1,04 M"; el monto exacto va en el tooltip */
  readonly fmtMontoCorto = (valor: any): string => {
    const v = Math.round(Number(valor) || 0);
    if (!v) { return ''; }
    if (v >= 999_500) { return (v / 1_000_000).toFixed(2).replace('.', ',').replace(/,?0+$/, '') + ' M'; }
    if (v >= 1_000) { return Math.round(v / 1_000) + ' mil'; }
    return String(v);
  };

  /** Etiquetas de barras: sin "0" sobre meses sin ventas */
  readonly fmtMontoSinCero = (valor: any): string => (Number(valor) ? this.fmtMonto(valor) : '');

  /** Ticks del eje Y: oculta ticks fraccionarios (0.5, 1.5…) que d3 genera con valores pequeños */
  readonly fmtEje = (valor: any): string => (Number.isInteger(Number(valor)) ? this.fmtMonto(valor) : '');

  /** Porcentajes de la leyenda de la torta: enteros (la leyenda agrega el "%") */
  readonly fmtPorcentaje = (valor: any): string => String(Math.round(Number(valor) || 0));

  /** Tooltip del gráfico de torta (ngx-charts lo inserta como HTML) */
  readonly fmtTooltipTorta = (arc: any): string => {
    const nombre = String(arc?.data?.name ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
    return `<span class="tooltip-label">${nombre}</span><span class="tooltip-val">${this.fmtMonto(arc?.data?.value)}</span>`;
  };

  // Método para calcular el total de ventas del mes
  calcularTotalVentasMes(): void {
    this.totalVentasMes = 0;
    if (this.dataestadistica && this.dataestadistica.length > 0) {
      this.dataestadistica.forEach((item: any) => {
        const valor = Number(item.value) || 0;
        this.totalVentasMes += valor;
      });
    }
    // Cargar ventas del mes completo para calcular totales por tipo de pago
    this.cargarVentasMesCompleto();
  }

  // Método para cargar todas las ventas del mes y calcular totales por tipo de pago
  cargarVentasMesCompleto(): void {
    const primerDia = new Date(this.fecha.getFullYear(), this.fecha.getMonth(), 1);
    const ultimoDia = new Date(this.fecha.getFullYear(), this.fecha.getMonth() + 1, 0);

    // Inicializar totales
    this.totalEfectivoMes = 0;
    this.totalTarjetaMes = 0;

    // Iterar por cada día del mes
    for (let d = new Date(primerDia); d <= ultimoDia; d.setDate(d.getDate() + 1)) {
      const fechaStr = d.getFullYear() + '-' +
                      (d.getMonth() + 1).toString().padStart(2, '0') + '-' +
                      d.getDate().toString().padStart(2, '0');

      this.api.getVentasDia(fechaStr).subscribe((ventas: any[]) => {
        if (ventas && ventas.length > 0) {
          ventas.forEach((venta: any) => {
            const totalImporte = Number(venta.totalimporte) || 0;
            const tipoPago = (venta.tipopago || '').toUpperCase();

            if (tipoPago === 'TARJETA') {
              this.totalTarjetaMes += totalImporte;
            } else if (tipoPago === 'EFECTIVO') {
              this.totalEfectivoMes += totalImporte;
            }
          });
        }
      });
    }
  }

  getVentasEstadisticaProductos(){
    // Enviar fecha completa (primer día del mes) para el SP
    this.mesActualparaProductos = this.fecha.getFullYear()+"-"+(this.fecha.getMonth()+1).toString().padStart(2,'0')+"-01";

    // Obtener ventas MENSUALES de productos más vendidos
    this.api.getVentasEstadisticaProductos(this.mesActualparaProductos).subscribe((data: any) => {
      console.log('Datos recibidos de productos mensuales:', data);
      this.dataestadisticaVentasProd = this.validateChartData(data);
      console.log('Datos validados para gráfico productos mensuales:', this.dataestadisticaVentasProd);
    });

    // Si hay un producto seleccionado, cargar sus ventas diarias
    if (this.productoSeleccionado) {
      this.cargarVentasDiariasProducto(this.productoSeleccionado);
    }
  }

  cargarVentasDiariasProducto(nombreProducto: string): void {
    const fecha = this.fecha.getFullYear()+"-"+(this.fecha.getMonth()+1).toString().padStart(2,'0')+"-01";

    this.api.getEstadisticasVentasMesProd(fecha, nombreProducto).subscribe((data: any) => {
      console.log('Datos recibidos de ventas diarias del producto:', nombreProducto, data);
      this.dataestadisticaVentasDiariaProd = this.validateChartData(data);
      this.promedioProductoDia = this.promedioPositivo(this.dataestadisticaVentasDiariaProd);
      this.coloresProductoDia = this.coloresPorRendimiento(this.dataestadisticaVentasDiariaProd, this.promedioProductoDia);
      console.log('Datos validados para gráfico ventas diarias:', this.dataestadisticaVentasDiariaProd);
    }, error => {
      console.error('Error al cargar ventas diarias del producto:', error);
      this.dataestadisticaVentasDiariaProd = [];
    });
  }

  iraproductos(){
    this.router.navigate(['/productos']);
  }

  // ---- Nueva venta: formulario flotante sobre el home (antes navegaba a /ingresoventa) ----
  mostrarIngresoVenta = false;

  iraventas(): void {
    this.mostrarIngresoVenta = true;
    document.body.style.overflow = 'hidden';   // el fondo no se desplaza bajo el panel
  }

  cerrarIngresoVenta(): void {
    this.mostrarIngresoVenta = false;
    document.body.style.overflow = '';
  }

  /** Se guardó una venta desde el panel: actualizar totales, gráficos y la tabla del día */
  onVentaGuardada(): void {
    this.refrescar();
  }

  iraenergia(){
    this.router.navigate(['/energia']);
  }

  iraclientes(){
    this.router.navigate(['/clientes']);
  }

  iragastos(){
    this.router.navigate(['/gastos']);
  }

  iraconciliacion(){
    this.router.navigate(['/conciliacion']);
  }

  mesAnterior(){
    this.fecha.setMonth(this.fecha.getMonth()-1);
    this.getVentasEstadistica();
    this.getVentasEstadisticaProductos();
  }

  mesSiguiente(){
    this.fecha.setMonth(this.fecha.getMonth()+1);
    this.getVentasEstadistica();
    this.getVentasEstadisticaProductos();
  }

  diaAnterior(){
    this.fecha.setDate(this.fecha.getDate()-1);
    this.getVentasDia();
  }

  diaSiguiente(){
    this.fecha.setDate(this.fecha.getDate()+1);
    this.getVentasDia();
  }

  obtenerNombreMes(mes: number): string {
    const meses = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
                   'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
    return meses[mes];
  }

  SendDataonChange(event: any) {
    this.ChangedFormat = event.target.value;
    this.changed = event.target.value;
    const fechaSeleccionada = new Date(event.target.value + 'T00:00:00');
    this.ChangedFormat2 = fechaSeleccionada.getDate().toString().padStart(2,'0');

    this.api.getVentasDia(this.changed).subscribe((data: any) => {
      this.dataconsultaventas = data || [];
      this.ultimaActualizacion = new Date();
      this.calcularTotales(); // Calcular totales
      this.aplicarFiltros();
      this.verificarBoletasEmitidas(); // Verificar estado de boletas
    });
  }

  // Método para emitir boleta
  async emitirBoleta(item: any, index: number): Promise<void> {
    // Validar que tenga monto e idventa
    if (!item.totalimporte || item.totalimporte <= 0) {
      this.showToast('error', 'Validación', 'El monto de la venta no es válido');
      return;
    }

    if (!item.idcorrelativo) {
      this.showToast('error', 'Validación', 'No se encontró el ID de la venta');
      return;
    }

    // Bloquear botón e iniciar contador
    item.emitiendo = true;
    item.contadorEmision = 15;

    // Iniciar contador regresivo
    const intervalo = setInterval(() => {
      if (item.contadorEmision > 0) {
        item.contadorEmision--;
      }
    }, 1000);

    try {
      // Llamar al servicio de emitir boleta con idventa
      const response: any = await this.api.emitirBoleta(
        item.idcorrelativo,  // ID correlativo de la venta
        item.totalimporte,
        `Venta #${item.idcorrelativo} - ${item.fechaventa}`
      ).toPromise();

      console.log('Respuesta emitir boleta:', response);

      // Detener contador
      clearInterval(intervalo);

      // Extraer número de folio de la respuesta
      const numeroFolio = response.folio || response.numero_folio || response.numeroFolio || 'N/A';

      // Actualizar el estado en la vista
      item.trazastattransbk = 'EMITIDO';  // Estado visual
      item.numeroFolio = numeroFolio;     // Guardar folio para descarga
      item.boletaEmitida = true;          // Flag para mostrar botón de descarga
      item.emitiendo = false;
      item.contadorEmision = 0;

      // Actualizar la fila visualmente
      this.dataconsultaventas[index] = { ...item };
      this.aplicarFiltros();

      // Ya no mostramos alert de confirmación

    } catch (error: any) {
      console.error('Error al emitir boleta:', error);

      // Detener contador en caso de error
      clearInterval(intervalo);

      item.emitiendo = false;
      item.contadorEmision = 0;
      this.showToast('error', 'Error al Emitir Boleta', error.error?.message || error.message || 'Error desconocido');
    }
  }

  // Método para ver boleta en ventana emergente
  async verBoleta(item: any): Promise<void> {
    if (!item.numeroFolio || item.numeroFolio === 'N/A') {
      this.showToast('info', 'Información', 'No hay boleta disponible para visualizar');
      return;
    }

    try {
      // Mostrar indicador de carga
      item.cargandoBoleta = true;

      // Obtener PDF desde el servidor
      const blob = await this.api.descargarBoletaPDF(item.numeroFolio).toPromise();

      if (!blob) {
        throw new Error('No se pudo obtener el archivo PDF');
      }

      // Crear URL temporal para visualización
      const url = window.URL.createObjectURL(blob);

      // Abrir en ventana emergente
      const ventana = window.open(url, '_blank', 'width=800,height=600,toolbar=no,menubar=no,scrollbars=yes');

      if (!ventana) {
        // Si el popup fue bloqueado, abrir en pestaña nueva
        window.open(url, '_blank');
      }

      // Limpiar URL después de un tiempo (dar tiempo para que se cargue)
      setTimeout(() => {
        window.URL.revokeObjectURL(url);
      }, 5000);

      item.cargandoBoleta = false;

    } catch (error: any) {
      console.error('Error al visualizar boleta:', error);
      item.cargandoBoleta = false;
      this.showToast('error', 'Error al Visualizar', error.error?.message || error.message || 'Error desconocido');
    }
  }

  // Método para eliminar venta
  async eliminarVenta(item: any, index: number): Promise<void> {
    // Validar que tenga idcorrelativo
    if (!item.idcorrelativo) {
      this.showToast('error', 'Error', 'No se encontró el ID correlativo de la venta');
      return;
    }

    // Guardar referencia para usar en el callback
    const itemToDelete = item;
    const itemIndex = index;

    // Mostrar modal de confirmación
    this.confirmModalData = item;
    this.showConfirmModal = true;

    // Definir callback de confirmación
    this.confirmCallback = async () => {
      try {
        // Bloquear botón
        itemToDelete.eliminando = true;

        // Obtener geolocalización
        const geoData = await this.obtenerGeolocalizacion();

        // Llamar al endpoint de eliminación
        await this.api.eliminarVenta(itemToDelete.idcorrelativo).toPromise();

        // Preparar datos para auditoría
        const dataProcesada = {
          idcorrelativo: itemToDelete.idcorrelativo,
          idventa: itemToDelete.idventa,
          totalimporte: itemToDelete.totalimporte,
          nroboleta: itemToDelete.nroboleta || 'N/A',
          fechaventa: itemToDelete.fechaventa
        };

        const auditoria = {
          hostorigen: geoData.query || 'localhost',
          modulo: '/api/productos/eliminar-venta',
          accionrealizada: 'Eliminación de venta',
          usuario: this.username || 'admin',
          detalles: `Eliminación lógica de venta #${itemToDelete.idcorrelativo} | Precisión: ${geoData.precision} | ISP: ${geoData.isp} | Exactitud: ${geoData.accuracy ? Math.round(geoData.accuracy) + 'm' : 'N/A'}`,
          dataprocesada: JSON.stringify({
            ...dataProcesada,
            geolocalizacion: {
              precision: geoData.precision,
              accuracy: geoData.accuracy,
              address: geoData.address,
              road: geoData.road,
              neighbourhood: geoData.neighbourhood,
              postcode: geoData.postcode,
              isp: geoData.isp,
              timezone: geoData.timezone,
              userAgent: geoData.userAgent,
              platform: geoData.platform,
              timestamp: geoData.timestamp
            }
          }),
          latitud: geoData.lat || 0,
          longitud: geoData.lon || 0,
          ciudad: geoData.city || 'Desconocida',
          region: geoData.regionName || 'Desconocida',
          pais: geoData.country || 'Chile'
        };

        // Registrar auditoría
        await this.api.registrarAuditoria(auditoria).toPromise();

        // Mostrar toast de éxito
        this.showToast('success', 'Venta Eliminada', 'La venta ha sido eliminada y registrada en auditoría');

        // Recargar la página después de 1 segundo
        setTimeout(() => {
          window.location.reload();
        }, 1000);

      } catch (error: any) {
        console.error('Error al eliminar venta:', error);
        itemToDelete.eliminando = false;
        this.showToast('error', 'Error al Eliminar', error.error?.message || error.message || 'Error desconocido');
      }
    };
  }

  // ========== MÉTODOS PARA EDICIÓN DE VENTAS ==========

  abrirModalEdicion(item: any): void {
    console.log('� Item completo recibido:', item);
    console.log('📅 Todas las propiedades del item:', Object.keys(item));
    console.log('📅 item.fechaventa:', item.fechaventa);
    console.log('📅 item.fecha (si existe):', item.fecha);
    console.log('📅 item.fechacreacion (si existe):', item.fechacreacion);

    const fechaConvertida = this.convertirFechaParaInput(item.fechaventa);
    console.log('📅 Fecha convertida para input:', fechaConvertida);

    // Crear una copia del item para editar
    this.ventaEditando = {
      idcorrelativo: item.idcorrelativo,
      idventa: item.idventa,
      fechaventa: fechaConvertida,
      totalarticulos: item.totalarticulos,
      subtotalventa: Number(item.subtotalventa),
      iva: Number(item.iva),
      totalimporte: Number(item.totalimporte),
      tipopago: item.tipopago,
      estadotransbank: item.estadotransbank || '',
      boletaEmitida: item.boletaEmitida,
      trazastattransbk: item.trazastattransbk,
      numeroFolio: item.numeroFolio
    };

    console.log('🔍 Venta editando completa:', this.ventaEditando);
    this.showEditModal = true;
  }

  convertirFechaParaInput(fecha: any): string {
    // Convertir el formato de fecha para el input datetime-local
    if (!fecha) {
      console.warn('⚠️ Fecha vacía o nula');
      return '';
    }

    try {
      let fechaObj: Date;

      if (typeof fecha === 'number') {
        // Si es un timestamp numérico
        fechaObj = new Date(fecha);
        console.log('📅 Fecha desde timestamp:', fechaObj);
      } else if (typeof fecha === 'string') {
        // Si viene en formato "DD-MM-YYYY HH:mm:ss" (formato chileno)
        if (fecha.includes('-') && fecha.split('-')[0].length === 2) {
          const partes = fecha.split(' ');
          const fechaParts = partes[0].split('-');
          const horaParts = partes[1] ? partes[1].split(':') : ['00', '00', '00'];

          fechaObj = new Date(
            parseInt(fechaParts[2]),  // año
            parseInt(fechaParts[1]) - 1,  // mes (0-11)
            parseInt(fechaParts[0]),  // día
            parseInt(horaParts[0]),  // hora
            parseInt(horaParts[1]),  // minutos
            parseInt(horaParts[2])   // segundos
          );
          console.log('📅 Fecha desde formato DD-MM-YYYY:', fechaObj);
        }
        // Si viene en formato "YYYY-MM-DD HH:mm:ss" o ISO
        else if (fecha.includes('-') && fecha.split('-')[0].length === 4) {
          fechaObj = new Date(fecha.replace(' ', 'T'));
          console.log('📅 Fecha desde formato YYYY-MM-DD:', fechaObj);
        }
        // Intentar parsearlo directamente
        else {
          fechaObj = new Date(fecha);
          console.log('📅 Fecha desde parse directo:', fechaObj);
        }
      } else if (fecha instanceof Date) {
        fechaObj = fecha;
        console.log('📅 Fecha ya es objeto Date:', fechaObj);
      } else {
        console.error('❌ Formato de fecha desconocido:', typeof fecha, fecha);
        return '';
      }

      // Validar que la fecha sea válida
      if (isNaN(fechaObj.getTime())) {
        console.error('❌ Fecha inválida después de conversión:', fecha);
        return '';
      }

      // Convertir a formato datetime-local (YYYY-MM-DDTHH:mm)
      const year = fechaObj.getFullYear();
      const month = String(fechaObj.getMonth() + 1).padStart(2, '0');
      const day = String(fechaObj.getDate()).padStart(2, '0');
      const hours = String(fechaObj.getHours()).padStart(2, '0');
      const minutes = String(fechaObj.getMinutes()).padStart(2, '0');

      const resultado = `${year}-${month}-${day}T${hours}:${minutes}`;
      console.log('✅ Fecha convertida exitosamente:', resultado);
      return resultado;
    } catch (error) {
      console.error('❌ Error al convertir fecha:', error, 'Fecha original:', fecha);
      return '';
    }
  }

  recalcularMontosDesdeTotal(): void {
    if (!this.ventaEditando) {
      return;
    }

    const total = Number(this.ventaEditando.totalimporte);
    if (!Number.isFinite(total) || total < 0) {
      return;
    }

    const subtotal = Math.round(total / 1.19);
    this.ventaEditando.subtotalventa = subtotal;
    this.ventaEditando.iva = Math.round(total - subtotal);
  }

  cerrarModalEdicion(): void {
    this.showEditModal = false;
    this.ventaEditando = null;
    this.guardando = false;
  }

  async guardarCambios(): Promise<void> {
    if (!this.ventaEditando || !this.ventaEditando.idcorrelativo) {
      this.showToast('error', 'Error', 'No se puede guardar: datos inválidos');
      return;
    }

    // Validaciones básicas
    if (this.ventaEditando.totalarticulos < 1) {
      this.showToast('error', 'Validación', 'El total de artículos debe ser mayor a 0');
      return;
    }

    if (this.ventaEditando.totalimporte <= 0) {
      this.showToast('error', 'Validación', 'El total importe debe ser mayor a 0');
      return;
    }

    this.guardando = true;

    try {
      // Obtener geolocalización
      const geoData = await this.obtenerGeolocalizacion();

      // Preparar datos para actualización
      const ventaActualizada = {
        idcorrelativo: this.ventaEditando.idcorrelativo,
        fechaventa: this.convertirFechaParaBackend(this.ventaEditando.fechaventa),
        totalarticulos: this.ventaEditando.totalarticulos,
        subtotalventa: this.ventaEditando.subtotalventa,
        iva: this.ventaEditando.iva,
        totalimporte: this.ventaEditando.totalimporte,
        tipopago: this.ventaEditando.tipopago,
        estadotransbank: this.ventaEditando.estadotransbank
      };

      // Llamar al servicio de actualización
      await this.api.actualizarVenta(ventaActualizada).toPromise();

      // Preparar auditoría
      const auditoria = {
        hostorigen: geoData.query || 'localhost',
        modulo: '/api/productos/actualizar-venta',
        accionrealizada: 'Actualización de venta',
        usuario: this.username || 'admin',
        detalles: `Edición de venta #${this.ventaEditando.idcorrelativo} | Precisión: ${geoData.precision} | ISP: ${geoData.isp} | Exactitud: ${geoData.accuracy ? Math.round(geoData.accuracy) + 'm' : 'N/A'}`,
        dataprocesada: JSON.stringify({
          ventaOriginal: this.confirmModalData,
          ventaActualizada: ventaActualizada,
          geolocalizacion: {
            precision: geoData.precision,
            accuracy: geoData.accuracy,
            address: geoData.address,
            road: geoData.road,
            neighbourhood: geoData.neighbourhood,
            postcode: geoData.postcode,
            isp: geoData.isp,
            timezone: geoData.timezone,
            userAgent: geoData.userAgent,
            platform: geoData.platform,
            timestamp: geoData.timestamp
          }
        }),
        latitud: geoData.lat || 0,
        longitud: geoData.lon || 0,
        ciudad: geoData.city || 'Desconocida',
        region: geoData.regionName || 'Desconocida',
        pais: geoData.country || 'Chile'
      };

      // Registrar auditoría
      await this.api.registrarAuditoria(auditoria).toPromise();

      // Mostrar toast de éxito
      this.showToast('success', 'Venta Actualizada', 'Los cambios han sido guardados exitosamente');

      // Cerrar modal
      this.cerrarModalEdicion();

      // Recargar datos después de 1 segundo
      setTimeout(() => {
        this.getVentasDia();
      }, 1000);

    } catch (error: any) {
      console.error('Error al actualizar venta:', error);
      this.guardando = false;
      this.showToast('error', 'Error al Actualizar', error.error?.message || error.message || 'Error desconocido');
    }
  }

  convertirFechaParaBackend(fechaInput: string): string {
    // Convertir al formato ISO que espera el backend: yyyy-MM-dd'T'HH:mm:ss
    if (!fechaInput) return '';

    try {
      const fecha = new Date(fechaInput);
      const year = fecha.getFullYear();
      const month = String(fecha.getMonth() + 1).padStart(2, '0');
      const day = String(fecha.getDate()).padStart(2, '0');
      const hours = String(fecha.getHours()).padStart(2, '0');
      const minutes = String(fecha.getMinutes()).padStart(2, '0');
      const seconds = String(fecha.getSeconds()).padStart(2, '0');

      // Formato ISO: yyyy-MM-ddTHH:mm:ss
      return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}`;
    } catch (error) {
      console.error('Error al convertir fecha para backend:', error);
      return '';
    }
  }

  // Método para obtener geolocalización: GPS primero, fallback a IP si usuario rechaza
  async obtenerGeolocalizacion(): Promise<any> {
    let geoData: any = {
      query: 'localhost',
      lat: -33.4489,
      lon: -70.6693,
      city: 'Desconocida',
      regionName: 'Desconocida',
      country: 'Chile',
      isp: 'Desconocido',
      timezone: 'America/Santiago',
      precision: 'low'
    };

    try {
      // 1. INTENTAR GPS PRIMERO (si usuario acepta)
      const posicion = await this.obtenerPosicionGPS();
      if (posicion) {
        geoData.lat = posicion.latitude;
        geoData.lon = posicion.longitude;
        geoData.accuracy = posicion.accuracy;
        geoData.precision = posicion.accuracy < 100 ? 'high' : 'medium';
        console.log('✅ Geolocalización GPS obtenida (usuario aceptó):', posicion);

        // Hacer reverse geocoding para obtener dirección exacta
        try {
          const locationData = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${posicion.latitude}&lon=${posicion.longitude}&zoom=18&addressdetails=1`,
            {
              headers: {
                'User-Agent': 'ConsultaPos/1.0'
              }
            }
          );
          const reverseGeo = await locationData.json();

          if (reverseGeo && reverseGeo.address) {
            geoData.city = reverseGeo.address.city || reverseGeo.address.town || reverseGeo.address.municipality || 'Desconocida';
            geoData.regionName = reverseGeo.address.state || reverseGeo.address.region || 'Desconocida';
            geoData.country = reverseGeo.address.country || 'Chile';
            geoData.address = reverseGeo.display_name;
            geoData.postcode = reverseGeo.address.postcode;
            geoData.road = reverseGeo.address.road;
            geoData.neighbourhood = reverseGeo.address.neighbourhood;
            console.log('✅ Dirección exacta obtenida:', reverseGeo.address);
          }
        } catch (geoError) {
          console.warn('⚠️ No se pudo obtener dirección exacta:', geoError);
        }
      } else {
        console.log('⚠️ GPS no disponible (usuario rechazó o no soportado), usando datos por defecto');
      }

      // Nota: ipapi.co removido para evitar errores CORS y límites de tasa (429)
      // La aplicación usará GPS si está disponible, o datos por defecto de Santiago, Chile
      console.log('ℹ️ Geolocalización por IP deshabilitada para evitar errores de CORS y límites de tasa');


      // 3. Agregar timestamp y metadata adicional
      geoData.timestamp = new Date().toISOString();
      geoData.userAgent = navigator.userAgent;
      geoData.platform = navigator.platform;
      geoData.language = navigator.language;

      console.log('📍 Geolocalización completa (método:', geoData.precision + '):', geoData);
      return geoData;

    } catch (error) {
      console.error('❌ Error general al obtener geolocalización:', error);
      return geoData; // Retornar datos por defecto
    }
  }

  // Método auxiliar para obtener posición GPS del navegador (silencioso, sin toasts molestos)
  private obtenerPosicionGPS(): Promise<any> {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        console.log('⚠️ Geolocalización no soportada por el navegador');
        resolve(null);
        return;
      }

      console.log('📍 Solicitando permiso de geolocalización al usuario...');

      const timeoutId = setTimeout(() => {
        console.log('⚠️ Timeout al obtener geolocalización GPS, usando fallback IP');
        resolve(null);
      }, 10000); // 10 segundos de timeout

      navigator.geolocation.getCurrentPosition(
        (position) => {
          clearTimeout(timeoutId);
          console.log('✅ Usuario ACEPTÓ geolocalización - Precisión:', Math.round(position.coords.accuracy) + 'm');
          resolve({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: position.coords.accuracy,
            altitude: position.coords.altitude,
            altitudeAccuracy: position.coords.altitudeAccuracy,
            heading: position.coords.heading,
            speed: position.coords.speed,
            timestamp: position.timestamp
          });
        },
        (error) => {
          clearTimeout(timeoutId);

          switch(error.code) {
            case error.PERMISSION_DENIED:
              console.log('⚠️ Usuario RECHAZÓ geolocalización - usando fallback IP');
              break;
            case error.POSITION_UNAVAILABLE:
              console.log('⚠️ Posición GPS no disponible - usando fallback IP');
              break;
            case error.TIMEOUT:
              console.log('⚠️ Timeout GPS - usando fallback IP');
              break;
          }

          // Retornar null silenciosamente para usar fallback IP
          resolve(null);
        },
        {
          enableHighAccuracy: true, // Usar GPS si está disponible
          timeout: 10000,
          maximumAge: 0 // No usar caché
        }
      );
    });
  }

  SendDataonChangeProd(event: any) {
    const nombreProducto = event.target.value;
    console.log('Producto seleccionado:', nombreProducto);
    this.productoSeleccionado = nombreProducto;
    this.cargarVentasDiariasProducto(nombreProducto);
  }

  onSelect(event: any) {
    console.log(event);
  }

  // Exporta las ventas visibles (respeta búsqueda, filtros y orden) con montos numéricos
  exportToExcel(): void {
    const filas = this.ventasFiltradas.map((v: any, i: number) => ({
      '#': i + 1,
      'idventa': v.idventa,
      'fechaventa': this.formatearFechaVenta(v.fechaventa),
      'Items': Number(v.totalarticulos) || 0,
      'Subtotal': Number(v.subtotalventa) || 0,
      'iva': Number(v.iva) || 0,
      'IMPORTE': Number(v.totalimporte) || 0,
      'tipopago': v.tipopago,
      'estadotransbank': v.estadotransbank,
      'BOLETA': this.esBoletaEmitida(v) ? `Folio ${v.numeroFolio || 'N/A'}` : 'Sin emitir'
    }));
    const ws: XLSX.WorkSheet = XLSX.utils.json_to_sheet(filas);
    const wb: XLSX.WorkBook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    XLSX.writeFile(wb, `ventas-detalle-${this.changed || 'dia'}.xlsx`);
  }

  // Alias para compatibilidad
  exportexcel(): void {
    this.exportToExcel();
  }

  // Métodos adicionales para gráficos
  onActivate(event: any): void {
    console.log('Activate', event);
  }

  onDeactivate(event: any): void {
    console.log('Deactivate', event);
  }

  // ========== MÉTODOS PARA SISTEMA DE TOASTS ==========

  showToast(type: 'success' | 'error' | 'info' | 'warning', title: string, message: string): void {
    const toast: Toast = {
      id: this.toastIdCounter++,
      type,
      title,
      message
    };

    this.toasts.push(toast);

    // Auto-remover después de 5 segundos
    setTimeout(() => {
      this.removeToast(toast);
    }, 5000);
  }

  removeToast(toast: Toast): void {
    const index = this.toasts.findIndex(t => t.id === toast.id);
    if (index > -1) {
      this.toasts.splice(index, 1);
    }
  }

  // ========== MÉTODOS PARA MODAL DE CONFIRMACIÓN ==========

  confirmarAccion(): void {
    this.showConfirmModal = false;
    if (this.confirmCallback) {
      this.confirmCallback();
      this.confirmCallback = null;
    }
    this.confirmModalData = null;
  }

  cancelarAccion(): void {
    this.showConfirmModal = false;
    this.confirmCallback = null;
    this.confirmModalData = null;
  }

  // ========== INTERFAZ RENOVADA: NAVEGACIÓN, FILTROS E INDICADORES ==========

  /** Vuelve al mes y día actuales y recarga todo el panel */
  irHoy(): void {
    this.fecha = new Date();
    this.getVentasEstadistica();
    this.getVentasDia();
    this.getVentasEstadisticaProductos();
  }

  /** Recarga los datos visibles sin registrar una nueva auditoría de acceso */
  refrescar(): void {
    this.getVentasEstadistica();
    this.getVentasDia();
    this.getVentasEstadisticaProductos();
    // Actualizar ignora la caché (y reescribe las cookies): una venta de un año cerrado puede editarse
    if (this.tabGrafico === 'anual') { this.cargarAnalisisAnual(true); }
    if (this.tabGrafico === 'anios') { this.cargarAnalisisAnios(true); }
  }

  seleccionarTab(tab: TabGrafico): void {
    this.tabGrafico = tab;
    if (tab === 'anual' && !this.filasMes.length) { this.cargarAnalisisAnual(); }
    if (tab === 'anios' && !this.filasAnio.length) { this.cargarAnalisisAnios(); }
  }

  // ---------- Análisis por mes ----------

  get anioHoy(): number { return new Date().getFullYear(); }

  cambiarAnio(delta: number): void {
    const nuevo = this.anioAnalisis + delta;
    if (nuevo > this.anioHoy) { return; }
    this.anioAnalisis = nuevo;
    this.cargarAnalisisAnual();
  }

  /** Total de cada mes de un año, sumando los días que entrega cons-estadis-mensual (12 consultas en paralelo) */
  private totalesDelAnio(anio: number, forzar = false): Observable<(number | null)[]> {
    const cerrado = anio < this.anioHoy;
    if (cerrado && !forzar) {
      const enCache = this.cacheTotalesAnio.get(anio) || this.leerTotalesCookie(anio);
      if (enCache) {
        this.cacheTotalesAnio.set(anio, enCache);
        return of(enCache);
      }
    }
    const meses = Array.from({ length: 12 }, (_, m) => {
      const fecha = `${anio}-${String(m + 1).padStart(2, '0')}-01`;
      if (new Date(anio, m, 1) > new Date()) { return of(0); }   // meses futuros: sin consultar
      return this.api.getEstadisticasVentasMes(fecha).pipe(
        map((dias: any[]) => (dias || []).reduce((t, d) => t + (Number(d.value) || 0), 0)),
        catchError(() => of(null))
      );
    });
    return forkJoin(meses).pipe(map(totales => {
      if (!totales.includes(null)) {
        this.cacheTotalesAnio.set(anio, totales);
        if (cerrado) { this.guardarTotalesCookie(anio, totales as number[]); }
      }
      return totales;
    }));
  }

  /** Cookie de un año cerrado: "v1|t1_t2_..._t12" (pesos enteros, ~100 bytes) */
  private guardarTotalesCookie(anio: number, totales: number[]): void {
    const valor = `${HomeComponent.COOKIE_TOTALES_VERSION}|${totales.map(t => Math.round(t)).join('_')}`;
    this.setCookie(HomeComponent.COOKIE_TOTALES_ANIO + anio, valor, 365);
  }

  private leerTotalesCookie(anio: number): number[] | null {
    const valor = this.getCookie(HomeComponent.COOKIE_TOTALES_ANIO + anio);
    const [version, datos] = (valor || '').split('|');
    if (version !== HomeComponent.COOKIE_TOTALES_VERSION || !datos) { return null; }
    const totales = datos.split('_').map(Number);
    return totales.length === 12 && totales.every(t => Number.isFinite(t) && t >= 0) ? totales : null;
  }

  // ---------- Análisis por año ----------

  /**
   * Carga años desde el actual hacia atrás hasta encontrar uno sin ventas (o el tope).
   * Los años cerrados salen de la caché/cookies; solo el año en curso se consulta siempre.
   */
  cargarAnalisisAnios(forzar = false): void {
    this.cargandoAnios = true;
    this.errorAnios = '';
    const totales = new Map<number, (number | null)[]>();
    const siguiente = (anio: number) => {
      this.totalesDelAnio(anio, forzar).subscribe(t => {
        const conVentas = t.some(v => (v || 0) > 0);
        if (conVentas || anio === this.anioHoy) { totales.set(anio, t); }
        if ((conVentas || anio === this.anioHoy) && this.anioHoy - anio < HomeComponent.ANIOS_MAXIMOS - 1) {
          siguiente(anio - 1);
        } else {
          this.armarAnalisisAnios(totales);
        }
      });
    };
    siguiente(this.anioHoy);
  }

  private armarAnalisisAnios(totales: Map<number, (number | null)[]>): void {
    const hoy = new Date();
    const anios = [...totales.keys()].sort((a, b) => a - b);
    const fallidos = anios.reduce((n, a) => n + (totales.get(a) || []).filter(v => v === null).length, 0);
    this.errorAnios = fallidos ? `No se pudieron cargar ${fallidos} meses; se cuentan como vacíos.` : '';
    this.filasAnio = anios.map(anio => {
      const t = (totales.get(anio) || []).map(v => v || 0);
      const enCurso = anio === hoy.getFullYear();
      const cerrados = t.filter((v, m) => !(enCurso && m >= hoy.getMonth()));   // el mes en curso no promedia
      const conVentas = cerrados.filter(v => v > 0);
      const ant = totales.get(anio - 1)?.map(v => v || 0);
      let variacion: number | null = null, periodoVariacion = '';
      if (ant) {
        const meses = t.map((_, m) => m).filter(m => !(enCurso && m >= hoy.getMonth()) && t[m] > 0 && ant[m] > 0);
        const sumA = meses.reduce((s, m) => s + t[m], 0), sumB = meses.reduce((s, m) => s + ant[m], 0);
        if (sumB) {
          variacion = Math.round(((sumA - sumB) / sumB) * 100);
          periodoVariacion = this.nombrarPeriodo(meses);
        }
      }
      return {
        anio, total: t.reduce((s, v) => s + v, 0), mesesConVentas: conVentas.length,
        promedioMensual: conVentas.length ? conVentas.reduce((s, v) => s + v, 0) / conVentas.length : 0,
        enCurso, variacion, periodoVariacion
      };
    });
    const azules = HomeComponent.AZULES_ANIOS;
    this.datosAnios = this.filasAnio.map(f => ({ name: String(f.anio), value: f.total }));
    this.datosAniosPromedio = this.filasAnio.map(f => ({ name: String(f.anio), value: Math.round(f.promedioMensual) }));
    this.coloresAnios = this.filasAnio.map((f, i) => ({
      name: String(f.anio),
      value: azules[Math.max(0, azules.length - (this.filasAnio.length - i))]   // el más reciente, el más intenso
    }));
    this.cargandoAnios = false;
  }

  /** "sep–nov", "ene", "año completo" o "5 meses comparables" */
  private nombrarPeriodo(meses: number[]): string {
    if (!meses.length) { return ''; }
    if (meses.length === 12) { return 'año completo'; }
    const nombre = (m: number) => HomeComponent.MESES_CORTOS[m];
    if (meses.length === 1) { return nombre(meses[0]); }
    const contiguos = meses[meses.length - 1] - meses[0] === meses.length - 1;
    return contiguos ? `${nombre(meses[0])}–${nombre(meses[meses.length - 1])}` : `${meses.length} meses comparables`;
  }

  filaAnio(nombre: string): FilaAnio | undefined {
    return this.filasAnio.find(f => String(f.anio) === String(nombre));
  }

  textoVariacionAnio(f: FilaAnio | undefined): string {
    if (!f || f.variacion === null) { return ''; }
    return `${f.variacion > 0 ? '+' : ''}${f.variacion}% vs ${f.anio - 1} (${f.periodoVariacion})`;
  }

  get mejorAnio(): FilaAnio | null {
    return this.filasAnio.reduce((m: FilaAnio | null, f) => (!m || f.total > m.total ? f : m), null);
  }

  get anioActualFila(): FilaAnio | undefined {
    return this.filasAnio.find(f => f.enCurso);
  }

  cargarAnalisisAnual(forzar = false): void {
    const anio = this.anioAnalisis;
    this.cargandoAnual = true;
    this.errorAnual = '';
    forkJoin([this.totalesDelAnio(anio, forzar), this.totalesDelAnio(anio - 1, forzar)]).subscribe(([actual, anterior]) => {
      if (anio !== this.anioAnalisis) { return; }   // el usuario ya cambió de año
      const hoy = new Date();
      this.filasMes = HomeComponent.MESES_GRAFICO.map((nombre, m) => ({
        mes: m, nombre, actual: actual[m], anterior: anterior[m],
        enCurso: anio === hoy.getFullYear() && m === hoy.getMonth()
      }));
      const fallidos = actual.filter(v => v === null).length + anterior.filter(v => v === null).length;
      this.errorAnual = fallidos ? `No se pudieron cargar ${fallidos} meses; se muestran como vacíos.` : '';
      this.armarGraficoAnual();
      this.cargandoAnual = false;
    });
  }

  armarGraficoAnual(): void {
    const actual = String(this.anioAnalisis), anterior = String(this.anioAnalisis - 1);
    this.datosAnual = this.filasMes.map(f => ({ name: f.nombre, value: f.actual || 0 }));
    this.datosAnualComparado = this.filasMes.map(f => ({
      name: f.nombre,
      series: [{ name: anterior, value: f.anterior || 0 }, { name: actual, value: f.actual || 0 }]
    }));
    this.coloresAnualComparado = [
      { name: anterior, value: this.COLOR_ANIO_ANTERIOR },
      { name: actual, value: this.COLOR_ANIO_ACTUAL }
    ];
    // Sin comparar: cada mes (incluido el en curso, con lo vendido hasta ahora) coloreado contra el
    // promedio de los meses CERRADOS con ventas: el mes en curso no entra al promedio porque aún crece
    const cerrados = this.filasMes.filter(f => !f.enCurso).map(f => ({ name: f.nombre, value: f.actual || 0 }));
    const promedio = this.promedioPositivo(cerrados);
    this.promedioMesAnual = promedio;
    this.coloresAnual = this.filasMes.map(f => ({
      name: f.nombre,
      value: this.colorRendimiento(f.actual || 0, promedio)
    }));
  }


  /** Variación % de un mes contra el mismo mes del año anterior (null si no hay base para comparar) */
  variacionMes(f: FilaMes): number | null {
    if (!f.anterior || f.actual === null) { return null; }
    return Math.round(((f.actual - f.anterior) / f.anterior) * 100);
  }

  /** Tooltip del gráfico sin comparar: relación con el promedio de los meses cerrados */
  textoMesVsPromedio(nombreMes: string, valor: any): string {
    if (!Number(valor)) { return ''; }
    const enCurso = this.filasMes.find(x => x.nombre === nombreMes)?.enCurso;
    const txt = this.textoVsPromedio(valor, this.promedioMesAnual);
    return txt && enCurso ? `${txt} (mes en curso)` : txt;
  }

  variacionPorNombre(nombreMes: string): string {
    const f = this.filasMes.find(x => x.nombre === nombreMes);
    if (!f) { return ''; }
    if (f.enCurso) { return 'Mes en curso (parcial)'; }
    const v = this.variacionMes(f);
    if (v === null) { return f.actual ? 'Sin ventas el año anterior' : ''; }
    return `${v > 0 ? '+' : ''}${v}% vs ${this.anioAnalisis - 1}`;
  }

  /**
   * Meses que se comparan: cerrados (el mes en curso es parcial) y con ventas en AMBOS años.
   * Un mes sin ventas el año anterior (p. ej. antes de que existiera el sistema) inflaría la variación.
   */
  get mesesCerradosAnual(): FilaMes[] {
    return this.filasMes.filter(f => !f.enCurso && new Date(this.anioAnalisis, f.mes, 1) <= new Date()
                                     && !!f.anterior && f.actual !== null);
  }

  get totalAnual(): number { return this.filasMes.reduce((t, f) => t + (f.actual || 0), 0); }

  get totalCerradoActual(): number { return this.mesesCerradosAnual.reduce((t, f) => t + (f.actual || 0), 0); }

  get totalCerradoAnterior(): number { return this.mesesCerradosAnual.reduce((t, f) => t + (f.anterior || 0), 0); }

  get variacionCerrada(): number | null {
    const ant = this.totalCerradoAnterior;
    return ant ? Math.round(((this.totalCerradoActual - ant) / ant) * 100) : null;
  }

  /** "sep–nov", "año completo" o "5 meses comparables" (meses con ventas en ambos años) */
  get periodoComparado(): string {
    const meses = this.mesesCerradosAnual.map(f => f.mes);
    if (!meses.length) { return ''; }
    if (meses.length === 12) { return 'año completo'; }
    const contiguos = meses[meses.length - 1] - meses[0] === meses.length - 1;
    const nombre = (m: number) => HomeComponent.MESES_CORTOS[m];
    if (meses.length === 1) { return nombre(meses[0]); }
    return contiguos ? `${nombre(meses[0])}–${nombre(meses[meses.length - 1])}` : `${meses.length} meses comparables`;
  }

  get mejorMesAnual(): FilaMes | null {
    return this.filasMes.reduce((m: FilaMes | null, f) => (f.actual && (!m || f.actual > (m.actual || 0)) ? f : m), null);
  }

  esBoletaEmitida(v: any): boolean {
    return v?.trazastattransbk === 'EMITIDO' || !!v?.boletaEmitida;
  }

  private static readonly MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

  /**
   * Formatea fechaventa como DD-MMM-YYYY HH24:MI:SS (ej. 07-dic-2026 16:58:59).
   * Acepta ISO ("2026-12-07T16:58:59.000-03:00") o "DD-MM-YYYY HH:mm:ss".
   * Toma la hora tal como viene (hora de Chile del servidor), sin convertir a la zona del navegador.
   * Si no reconoce el formato, devuelve el valor original.
   */
  formatearFechaVenta(fecha: any): string {
    const texto = String(fecha ?? '');
    const iso = texto.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
    const cl = texto.match(/^(\d{2})-(\d{2})-(\d{4})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
    const [anio, mes, dia, hh, mi, ss] = iso
      ? [iso[1], iso[2], iso[3], iso[4], iso[5], iso[6]]
      : cl ? [cl[3], cl[2], cl[1], cl[4], cl[5], cl[6]] : [];
    const nombreMes = HomeComponent.MESES_CORTOS[Number(mes) - 1];
    if (!anio || !nombreMes) return texto;
    return `${dia}-${nombreMes}-${anio} ${hh}:${mi}:${ss ?? '00'}`;
  }

  clasePago(tipo: string): string {
    return (tipo || '').toLowerCase();
  }

  /** Recalcula la lista visible de la tabla (búsqueda + filtros + orden) */
  aplicarFiltros(): void {
    const q = this.busqueda.trim().toLowerCase();
    let lista = (this.dataconsultaventas || []).filter((v: any) => {
      if (this.filtroPago !== 'TODOS' && (v.tipopago || '').toUpperCase() !== this.filtroPago) return false;
      if (this.filtroBoleta === 'EMITIDAS' && !this.esBoletaEmitida(v)) return false;
      if (this.filtroBoleta === 'PENDIENTES' && this.esBoletaEmitida(v)) return false;
      if (q) {
        const texto = [v.idventa, v.idcorrelativo, v.fechaventa, v.totalimporte, v.tipopago, v.estadotransbank, v.numeroFolio]
          .join(' ').toLowerCase();
        if (!texto.includes(q)) return false;
      }
      return true;
    });

    if (this.ordenCampo) {
      const campo = this.ordenCampo;
      const dir = this.ordenDir;
      lista = [...lista].sort((a: any, b: any) =>
        String(a[campo] ?? '').localeCompare(String(b[campo] ?? ''), 'es', { numeric: true }) * dir);
    }

    this.ventasFiltradas = lista;
  }

  ordenarPor(campo: string): void {
    if (this.ordenCampo === campo) {
      this.ordenDir = this.ordenDir === 1 ? -1 : 1;
    } else {
      this.ordenCampo = campo;
      this.ordenDir = 1;
    }
    this.aplicarFiltros();
  }

  iconoOrden(campo: string): string {
    if (this.ordenCampo !== campo) return 'unfold_more';
    return this.ordenDir === 1 ? 'arrow_upward' : 'arrow_downward';
  }

  setFiltroPago(filtro: FiltroPago): void {
    this.filtroPago = filtro;
    this.aplicarFiltros();
  }

  setFiltroBoleta(filtro: FiltroBoleta): void {
    this.filtroBoleta = this.filtroBoleta === filtro ? 'TODAS' : filtro;
    this.aplicarFiltros();
  }

  limpiarFiltros(): void {
    this.busqueda = '';
    this.filtroPago = 'TODOS';
    this.filtroBoleta = 'TODAS';
    this.ordenCampo = '';
    this.ordenDir = 1;
    this.aplicarFiltros();
  }

  get hayFiltrosActivos(): boolean {
    return !!this.busqueda.trim() || this.filtroPago !== 'TODOS' || this.filtroBoleta !== 'TODAS';
  }

  contarPago(tipo: FiltroPago): number {
    const ventas = this.dataconsultaventas || [];
    if (tipo === 'TODOS') return ventas.length;
    return ventas.filter((v: any) => (v.tipopago || '').toUpperCase() === tipo).length;
  }

  /** Índice de la venta en la lista original (los métodos existentes lo usan) */
  indiceOriginal(item: any): number {
    return (this.dataconsultaventas || []).indexOf(item);
  }

  trackByVenta(index: number, item: any): any {
    return item?.idcorrelativo ?? index;
  }

  porcentaje(valor: number, total: number): number {
    return total > 0 ? Math.round((valor * 100) / total) : 0;
  }

  // ---- Indicadores del día ----
  get cantidadVentasDia(): number {
    return (this.dataconsultaventas || []).length;
  }

  get totalEfectivoDia(): number {
    return this.totalMonto - this.totalTarjeta;
  }

  get ticketPromedioDia(): number {
    return this.cantidadVentasDia ? this.totalMonto / this.cantidadVentasDia : 0;
  }

  get boletasPendientesDia(): number {
    return (this.dataconsultaventas || []).filter((v: any) => !this.esBoletaEmitida(v)).length;
  }

  // ---- Indicadores del mes ----
  get diasConVentas(): number {
    return this.dataestadistica.filter((d: any) => Number(d.value) > 0).length;
  }

  get promedioDiarioMes(): number {
    return this.diasConVentas ? this.totalVentasMes / this.diasConVentas : 0;
  }

  get mejorDiaNombre(): string {
    const mejor = this.dataestadistica.reduce((m: any, d: any) => (!m || Number(d.value) > Number(m.value) ? d : m), null);
    return mejor && Number(mejor.value) > 0 ? String(mejor.name) : '—';
  }

  get mejorDiaValor(): number {
    return this.dataestadistica.reduce((max: number, d: any) => Math.max(max, Number(d.value) || 0), 0);
  }

  get totalPagosMes(): number {
    return this.totalEfectivoMes + this.totalTarjetaMes;
  }
}
