import { Component, EventEmitter, HostListener, Input, OnInit, Output } from '@angular/core';
import { FormBuilder, FormGroup, Validators, FormArray } from '@angular/forms';
import { ApiService } from '../../service/api.service';
import { Venta, DetalleVenta, Producto } from '../../models/venta.model';
import { Router } from '@angular/router';

@Component({
  selector: 'app-ingresoventa',
  templateUrl: './ingresoventa.component.html',
  styleUrls: ['./ingresoventa.component.css']
})
export class IngresoventaComponent implements OnInit {

  /** true: se muestra como panel flotante sobre el home; false: página /ingresoventa */
  @Input() modal = false;
  /** El usuario cerró el panel (solo en modo modal) */
  @Output() cerrar = new EventEmitter<void>();
  /** Se guardó una venta: el home recarga sus datos */
  @Output() guardada = new EventEmitter<void>();

  ventaForm!: FormGroup;
  productos: Producto[] = [];
  mostrarMensaje: boolean = false;
  mensajeTexto: string = '';
  mensajeTipo: 'success' | 'error' = 'success';
  guardando: boolean = false;

  tiposPago = [
    { value: 'EFECTIVO', label: 'Efectivo' },
    { value: 'TARJETA', label: 'Tarjeta' },
    { value: 'TRANSFERENCIA', label: 'Transferencia' }
  ];

  constructor(
    private fb: FormBuilder,
    private api: ApiService,
    private router: Router
  ) {}

  ngOnInit(): void {
    this.inicializarFormulario();
    // this.cargarProductos(); // Comentado: no es necesario cargar productos
    this.agregarDetalle(); // Agregar primera línea de detalle
    this.registrarAuditoriaConsultaIngresoVenta();
  }

  async registrarAuditoriaConsultaIngresoVenta(): Promise<void> {
    try {
      const geoData = await this.obtenerGeolocalizacion();
      const auditoria = {
        hostorigen: geoData.query || 'localhost',
        modulo: '/ingresoventa',
        accionrealizada: 'Consulta Ingreso Venta',
        usuario: 'hp',
        detalles: `Acceso al formulario de ingreso de ventas | Precisión: ${geoData.precision} | ISP: ${geoData.isp}`,
        dataprocesada: JSON.stringify({
          fecha_acceso: new Date().toISOString(),
          url: window.location.href,
          geolocalizacion: { precision: geoData.precision, isp: geoData.isp, userAgent: geoData.userAgent }
        }),
        latitud: geoData.lat || 0,
        longitud: geoData.lon || 0,
        ciudad: geoData.city || 'Desconocida',
        region: geoData.regionName || 'Desconocida',
        pais: geoData.country || 'Chile'
      };
      this.api.registrarAuditoria(auditoria).subscribe(
        () => console.log('✅ Auditoría ingreso venta registrada'),
        (error) => console.warn('⚠️ Error auditoría ingreso venta:', error)
      );
    } catch (error) {
      console.error('❌ Error auditoría ingreso venta:', error);
    }
  }

  async obtenerGeolocalizacion(): Promise<any> {
    let geoData: any = {
      query: 'localhost', lat: -33.4489, lon: -70.6693, city: 'Desconocida',
      regionName: 'Desconocida', country: 'Chile', isp: 'Desconocido',
      timezone: 'America/Santiago', precision: 'low'
    };
    try {
      const posicion = await this.obtenerPosicionGPS();
      if (posicion) {
        geoData.lat = posicion.latitude;
        geoData.lon = posicion.longitude;
        geoData.accuracy = posicion.accuracy;
        geoData.precision = posicion.accuracy < 100 ? 'high' : 'medium';
      }
      // Nota: ipapi.co removido para evitar errores CORS y límites de tasa
      // Se usa solo GPS o datos por defecto
      geoData.timestamp = new Date().toISOString();
      geoData.userAgent = navigator.userAgent;
      geoData.platform = navigator.platform;
      return geoData;
    } catch (error) {
      return geoData;
    }
  }

  private obtenerPosicionGPS(): Promise<any> {
    return new Promise((resolve) => {
      if (!navigator.geolocation) { resolve(null); return; }
      const timeoutId = setTimeout(() => resolve(null), 10000);
      navigator.geolocation.getCurrentPosition(
        (position) => {
          clearTimeout(timeoutId);
          resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy });
        },
        () => { clearTimeout(timeoutId); resolve(null); },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    });
  }

  private obtenerFechaActualSantiago(): string {
    const partes = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Santiago',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());
    const valores = Object.fromEntries(partes.map(({ type, value }) => [type, value]));

    return `${valores['year']}-${valores['month']}-${valores['day']}`;
  }

  inicializarFormulario(): void {
    const hoy = this.obtenerFechaActualSantiago();

    this.ventaForm = this.fb.group({
      // Datos del encabezado
      fechaventa: [hoy, Validators.required],
      nroboleta: [''], // Sin validación requerida
      tipopago: ['EFECTIVO', Validators.required],

      // Datos opcionales de Transbank
      comisiontbk: [0],
      comunicacionpos: [''],
      estadotransbank: [''],
      trazastattransbk: [''],
      longmsgtransbank: [''],

      // Array de detalles
      detalles: this.fb.array([])
    });

    // Suscribirse a cambios en los detalles para recalcular totales
    this.ventaForm.get('detalles')?.valueChanges.subscribe(() => {
      this.calcularTotales();
    });
  }

  cargarProductos(): void {
    this.api.getProductos().subscribe(
      (data: Producto[]) => {
        this.productos = data;
      },
      error => {
        console.error('Error al cargar productos:', error);
        this.mostrarMensajeAlerta('Error al cargar productos', 'error');
      }
    );
  }

  get detalles(): FormArray {
    return this.ventaForm.get('detalles') as FormArray;
  }

  crearDetalle(): FormGroup {
    return this.fb.group({
      idproducto: ['', Validators.required],
      nombreproducto: [''], // Sin validación requerida
      cantidad: [1, [Validators.required, Validators.min(1)]],
      preciounitario: [0, [Validators.required, Validators.min(0)]],
      preciosubtotal: [0]
    });
  }

  agregarDetalle(): void {
    this.detalles.push(this.crearDetalle());
  }

  eliminarDetalle(index: number): void {
    if (this.detalles.length > 1) {
      this.detalles.removeAt(index);
      this.calcularTotales();
    }
  }

  onProductoChange(index: number): void {
    // Comentado: Ya no se usa autocompletado desde catálogo de productos
    // const detalle = this.detalles.at(index);
    // const idproducto = detalle.get('idproducto')?.value;
    //
    // // Intentar buscar el producto en el catálogo (opcional)
    // const producto = this.productos.find(p => p.idproducto == idproducto);
    //
    // if (producto) {
    //   // Si encuentra el producto, autocompletar datos
    //   detalle.patchValue({
    //     nombreproducto: producto.nombreproducto,
    //     preciounitario: producto.preciounit
    //   });
    //   this.calcularSubtotalDetalle(index);
    // }
    // Si no encuentra el producto, permitir entrada manual sin error
  }

  onCantidadChange(index: number): void {
    this.calcularSubtotalDetalle(index);
  }

  calcularSubtotalDetalle(index: number): void {
    const detalle = this.detalles.at(index);
    const cantidad = detalle.get('cantidad')?.value || 0;
    const preciounitario = detalle.get('preciounitario')?.value || 0;
    const subtotal = cantidad * preciounitario;

    detalle.patchValue({
      preciosubtotal: subtotal
    }, { emitEvent: false });

    this.calcularTotales();
  }

  calcularTotales(): void {
    let totalArticulos = 0;
    let totalImporte = 0; // Total con IVA incluido (precio de venta)

    this.detalles.controls.forEach(detalle => {
      const cantidad = detalle.get('cantidad')?.value || 0;
      const subtotal = detalle.get('preciosubtotal')?.value || 0;

      totalArticulos += Number(cantidad);
      totalImporte += Number(subtotal); // Suma de precios de venta (con IVA)
    });

    // El total ingresado ya incluye IVA (precio de venta al cliente)
    // Subtotal = 81% del total (precio neto sin IVA)
    // IVA = 19% del total
    const subtotalVenta = totalImporte / 1.19; // Precio neto = Total / 1.19
    const iva = totalImporte - subtotalVenta; // IVA = Total - Subtotal

    // Actualizar valores calculados (sin validaciones para estos campos)
    this.ventaForm.patchValue({
      totalarticulos: totalArticulos,
      subtotalventa: subtotalVenta.toFixed(2),
      iva: iva.toFixed(2),
      totalimporte: totalImporte.toFixed(2)
    }, { emitEvent: false });
  }

  getTotalArticulos(): number {
    return this.detalles.controls.reduce((total, detalle) => {
      return total + (Number(detalle.get('cantidad')?.value) || 0);
    }, 0);
  }

  getTotalImporte(): number {
    // Total con IVA incluido (suma de precios de venta)
    return this.detalles.controls.reduce((total, detalle) => {
      return total + (Number(detalle.get('preciosubtotal')?.value) || 0);
    }, 0);
  }

  getSubtotalVenta(): number {
    // Subtotal = 81% del total (precio neto sin IVA)
    return this.getTotalImporte() / 1.19;
  }

  getIVA(): number {
    // IVA = 19% del total = Total - Subtotal
    return this.getTotalImporte() - this.getSubtotalVenta();
  }

  async guardarVenta(): Promise<void> {
    if (this.ventaForm.invalid) {
      this.mostrarMensajeAlerta('Por favor complete todos los campos requeridos', 'error');
      this.marcarCamposComoTocados();
      return;
    }

    if (this.detalles.length === 0) {
      this.mostrarMensajeAlerta('Debe agregar al menos un producto', 'error');
      return;
    }

    this.guardando = true;

    try {
      // Obtener fecha con hora actual como timestamp/ISO
      const fechaInput = this.ventaForm.get('fechaventa')?.value; // YYYY-MM-DD del input
      const now = new Date();

      // Crear objeto Date con la fecha seleccionada y la hora actual
      const [year, month, day] = fechaInput.split('-').map(Number);
      const fechaConHora = new Date(year, month - 1, day, now.getHours(), now.getMinutes(), now.getSeconds());

      // Convertir a timestamp (milisegundos) que Java puede interpretar
      const fechaTimestamp = fechaConHora.getTime();

      // Preparar datos del encabezado
      const venta: Venta = {
        fechaventa: fechaTimestamp, // Enviar como timestamp numérico
        nroboleta: this.ventaForm.get('nroboleta')?.value || '',
        totalarticulos: Math.round(this.getTotalArticulos()), // int
        subtotalventa: Math.round(this.getSubtotalVenta()), // int
        iva: Math.round(this.getIVA()), // int
        totalimporte: Math.round(this.getTotalImporte()), // int
        tipopago: this.ventaForm.get('tipopago')?.value || 'EFECTIVO',
        comisiontbk: Math.round(Number(this.ventaForm.get('comisiontbk')?.value) || 0), // int
        comunicacionpos: 'INGRESO MANUAL', // Identificador de venta manual
        estadotransbank: this.ventaForm.get('estadotransbank')?.value || '',
        trazastattransbk: this.ventaForm.get('trazastattransbk')?.value || '',
        longmsgtransbank: this.ventaForm.get('longmsgtransbank')?.value || ''
      };

      console.log('Enviando venta al backend:', venta);

      // Insertar encabezado de venta
      const ventaResult = await this.api.insertarVenta(venta).toPromise();
      console.log('Respuesta del backend insertarVenta:', ventaResult);
      console.log('Tipo de respuesta:', typeof ventaResult);

      // Intentar obtener el ID de diferentes formas posibles
      let idventa;

      if (typeof ventaResult === 'number' && ventaResult > 0) {
        // Si el backend devuelve directamente un número válido
        idventa = ventaResult;
      } else if (typeof ventaResult === 'object' && ventaResult !== null) {
        // Si el backend devuelve un objeto
        idventa = ventaResult.idventa || ventaResult.id || ventaResult.IdVenta || ventaResult.ID;
      }

      // Si no se obtiene un ID válido del backend, generar uno basado en timestamp
      if (!idventa || idventa === 0) {
        console.warn('⚠️ ADVERTENCIA: El backend retornó ID inválido, generando ID manual');
        // Generar ID en formato YYMMDDHHMMSS
        const now = new Date();
        const yy = now.getFullYear().toString().slice(-2);
        const mm = (now.getMonth() + 1).toString().padStart(2, '0');
        const dd = now.getDate().toString().padStart(2, '0');
        const hh = now.getHours().toString().padStart(2, '0');
        const min = now.getMinutes().toString().padStart(2, '0');
        const ss = now.getSeconds().toString().padStart(2, '0');
        idventa = Number(yy + mm + dd + hh + min + ss);
        console.log('✅ ID generado manualmente:', idventa);
      }

      console.log('ID de venta a usar:', idventa);

      // Insertar detalles
      for (const detalleControl of this.detalles.controls) {
        const detalle: DetalleVenta = {
          idventa: idventa,
          nombreproducto: detalleControl.get('nombreproducto')?.value || '',
          idproducto: Math.round(Number(detalleControl.get('idproducto')?.value)),
          cantidad: Math.round(Number(detalleControl.get('cantidad')?.value)),
          preciosubtotal: Math.round(Number(detalleControl.get('preciosubtotal')?.value))
        };

        console.log('Insertando detalle:', detalle);
        await this.api.insertarDetalleVenta(detalle).toPromise();
      }

      this.mostrarMensajeAlerta('Venta guardada exitosamente', 'success');
      this.limpiarFormulario();
      this.guardada.emit();

    } catch (error) {
      console.error('Error al guardar venta:', error);
      this.mostrarMensajeAlerta('Error al guardar la venta. Por favor intente nuevamente.', 'error');
    } finally {
      this.guardando = false;
    }
  }

  marcarCamposComoTocados(): void {
    Object.keys(this.ventaForm.controls).forEach(key => {
      this.ventaForm.get(key)?.markAsTouched();
    });

    this.detalles.controls.forEach(detalle => {
      Object.keys(detalle.value).forEach(key => {
        detalle.get(key)?.markAsTouched();
      });
    });
  }

  limpiarFormulario(): void {
    this.ventaForm.reset({
      fechaventa: this.obtenerFechaActualSantiago(),
      tipopago: 'EFECTIVO',
      comisiontbk: 0
    });

    // Limpiar array de detalles
    while (this.detalles.length > 0) {
      this.detalles.removeAt(0);
    }

    // Agregar una línea vacía
    this.agregarDetalle();
  }

  mostrarMensajeAlerta(texto: string, tipo: 'success' | 'error'): void {
    this.mensajeTexto = texto;
    this.mensajeTipo = tipo;
    this.mostrarMensaje = true;

    setTimeout(() => {
      this.mostrarMensaje = false;
    }, 5000);
  }

  cerrarMensaje(): void {
    this.mostrarMensaje = false;
  }

  volverHome(): void {
    if (!this.modal) {
      this.router.navigate(['/']);
      return;
    }
    if (this.guardando) { return; }
    if (this.tieneDatosSinGuardar() && !confirm('Hay una venta en curso sin guardar. ¿Descartarla y cerrar?')) {
      return;
    }
    this.cerrar.emit();
  }

  /** Escape cierra el panel flotante (con confirmación si hay datos) */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.modal) { this.volverHome(); }
  }

  /** ¿El usuario escribió algo que se perdería al cerrar? */
  tieneDatosSinGuardar(): boolean {
    return this.detalles.controls.some(d => !!d.get('idproducto')?.value || Number(d.get('preciounitario')?.value) > 0)
      || !!this.ventaForm.get('nroboleta')?.value;
  }

  /** Montos en formato chileno: punto de miles, sin decimales */
  formatearMonto(valor: number): string {
    return Math.round(Number(valor) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }
}
