import { Component, HostListener } from '@angular/core';
import { ApiService } from '../../service/api.service';
import { Router } from '@angular/router';

@Component({
  selector: 'app-productos',
  templateUrl: './productos.component.html',
  styleUrls: ['../../shared/estilos/ui-base.css', './productos.component.css']
})


export class ProductosComponent {
  dataProductos : any[] = [];

  // Variables para el modal de edición
  mostrarModal: boolean = false;
  productoEditando: any = null;
  modoEdicion: boolean = true; // true = editar, false = nuevo

  // Mensajes de alerta
  mostrarMensaje: boolean = false;
  mensajeTexto: string = '';
  mensajeTipo: 'success' | 'error' = 'success';

  // Vista de la tabla (solo presentación: no cambia datos)
  busqueda = '';
  filtroEstado: 'TODOS' | 'ACTIVO' | 'INACTIVO' = 'TODOS';
  ordenCampo: 'idproductos' | 'nombreproducto' | 'precio' | 'cantidaddisponible' | 'nroposicion' | 'estado' = 'idproductos';
  ordenDir: 1 | -1 = 1;
  private static readonly MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

  constructor(private ApiService: ApiService, private router: Router){
  }

  get productosFiltrados(): any[] {
    const q = this.busqueda.trim().toLowerCase();
    return this.dataProductos
      .filter(p => this.filtroEstado === 'TODOS' || p.estado === this.filtroEstado)
      .filter(p => !q || String(p.nombreproducto ?? '').toLowerCase().includes(q) || String(p.idproductos) === q)
      .sort((a, b) => {
        const x = a[this.ordenCampo], y = b[this.ordenCampo];
        return this.ordenDir * String(x ?? '').localeCompare(String(y ?? ''), 'es', { numeric: true, sensitivity: 'base' });
      });
  }

  ordenarPor(campo: ProductosComponent['ordenCampo']): void {
    this.ordenDir = this.ordenCampo === campo ? (this.ordenDir === 1 ? -1 : 1) : 1;
    this.ordenCampo = campo;
  }

  iconoOrden(campo: string): string {
    return this.ordenCampo !== campo ? 'unfold_more' : (this.ordenDir === 1 ? 'arrow_upward' : 'arrow_downward');
  }

  contar(estado: 'ACTIVO' | 'INACTIVO'): number {
    return this.dataProductos.filter(p => p.estado === estado).length;
  }

  get sinStock(): number {
    return this.dataProductos.filter(p => p.estado === 'ACTIVO' && Number(p.cantidaddisponible) <= 0).length;
  }

  trackByProducto(_: number, p: any): any { return p.idproductos; }

  /** Montos en formato chileno: punto de miles, sin decimales */
  formatearMonto(valor: any): string {
    return Math.round(Number(valor) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  /** "2023-01-01" → "01-ene-2023" (mismo formato de fechas que el home) */
  formatearFecha(valor: any): string {
    const m = String(valor ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}-${ProductosComponent.MESES_CORTOS[Number(m[2]) - 1]}-${m[1]}` : String(valor ?? '');
  }

  /** Esc cierra el modal de producto */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.mostrarModal) { this.cerrarModal(); }
  }



  ngOnInit(): void{
    this.llenarDataProductos();
    this.registrarAuditoriaConsultaProductos();
    console.log("ngOnInit(): ");
  }

  // Método para registrar auditoría de consulta de productos
  async registrarAuditoriaConsultaProductos(): Promise<void> {
    try {
      const geoData = await this.obtenerGeolocalizacion();

      const auditoria = {
        hostorigen: geoData.query || 'localhost',
        modulo: '/productos',
        accionrealizada: 'Consulta Productos',
        usuario: 'hp',
        detalles: `Acceso al módulo de productos | Precisión: ${geoData.precision} | ISP: ${geoData.isp} | Ciudad: ${geoData.city}`,
        dataprocesada: JSON.stringify({
          fecha_acceso: new Date().toISOString(),
          url: window.location.href,
          total_productos: this.dataProductos.length,
          geolocalizacion: {
            precision: geoData.precision,
            accuracy: geoData.accuracy,
            isp: geoData.isp,
            timezone: geoData.timezone,
            userAgent: geoData.userAgent,
            platform: geoData.platform
          }
        }),
        latitud: geoData.lat || 0,
        longitud: geoData.lon || 0,
        ciudad: geoData.city || 'Desconocida',
        region: geoData.regionName || 'Desconocida',
        pais: geoData.country || 'Chile'
      };

      this.ApiService.registrarAuditoria(auditoria).subscribe(
        () => console.log('✅ Auditoría productos registrada'),
        (error) => console.warn('⚠️ Error auditoría productos:', error)
      );
    } catch (error) {
      console.error('❌ Error al registrar auditoría productos:', error);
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
          resolve({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: position.coords.accuracy
          });
        },
        () => { clearTimeout(timeoutId); resolve(null); },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    });
  }


  llenarDataProductos(){
    this.ApiService.getData().subscribe( dataProductos => {
      this.dataProductos = dataProductos;
    })
  }

  iraclientes(){
    this.router.navigate(['/clientes']);
  }
  iraenergia(){
    this.router.navigate(['/energia']);
  }
  iragastos(){
    this.router.navigate(['/gastos']);
  }
  iraproductos(){
    this.router.navigate(['/productos']);
  }

  iraventas(){
    this.router.navigate(['/home']);
  }
  
  iraconciliacion(){
    this.router.navigate(['/conciliacion']);
  }

  abrirModalEditar(producto: any): void {
    // Crear una copia del producto para editar
    this.productoEditando = { ...producto };
    this.modoEdicion = true;
    this.mostrarModal = true;
  }

  abrirModalNuevo(): void {
    // Crear producto vacío con valores por defecto
    const hoy = new Date().toISOString().split('T')[0];
    this.productoEditando = {
      idproductos: null,
      nombreproducto: '',
      precio: 0,
      fechacreacion: hoy,
      estado: 'ACTIVO',
      nroposicion: 0,
      cantidaddisponible: 0
    };
    this.modoEdicion = false;
    this.mostrarModal = true;
  }

  cerrarModal(): void {
    this.mostrarModal = false;
    this.productoEditando = null;
  }

  onOverlayMouseDown(event: MouseEvent): void {
    // Solo cerrar si el click es directamente en el overlay, no en el contenido
    if (event.target === event.currentTarget) {
      this.cerrarModal();
    }
  }

  guardarProducto(): void {
    if (!this.productoEditando) return;

    // Validaciones básicas
    if (!this.productoEditando.nombreproducto || this.productoEditando.nombreproducto.trim() === '') {
      this.mostrarMensajeAlerta('El nombre del producto es requerido', 'error');
      return;
    }

    if (this.productoEditando.precio < 0) {
      this.mostrarMensajeAlerta('El precio debe ser mayor o igual a 0', 'error');
      return;
    }

    if (this.modoEdicion) {
      // EDITAR producto existente
      const productoActualizar = {
        idproductos: this.productoEditando.idproductos,
        nombreproducto: this.productoEditando.nombreproducto,
        precio: Number(this.productoEditando.precio),
        fechacreacion: this.productoEditando.fechacreacion,
        estado: this.productoEditando.estado,
        nroposicion: Number(this.productoEditando.nroposicion),
        cantidaddisponible: Number(this.productoEditando.cantidaddisponible)
      };

      console.log('Actualizando producto:', productoActualizar);

      this.ApiService.actualizarProducto(productoActualizar).subscribe(
        (response) => {
          console.log('Producto actualizado:', response);
          this.mostrarMensajeAlerta('Producto actualizado exitosamente', 'success');
          this.cerrarModal();
          this.llenarDataProductos(); // Recargar la tabla
        },
        (error) => {
          console.error('Error al actualizar producto:', error);
          this.mostrarMensajeAlerta('Error al actualizar el producto', 'error');
        }
      );
    } else {
      // AGREGAR nuevo producto
      const productoNuevo = {
        nombreproducto: this.productoEditando.nombreproducto,
        precio: Number(this.productoEditando.precio),
        fechacreacion: this.productoEditando.fechacreacion,
        estado: this.productoEditando.estado,
        nroposicion: Number(this.productoEditando.nroposicion),
        cantidaddisponible: Number(this.productoEditando.cantidaddisponible)
      };

      console.log('Agregando nuevo producto:', productoNuevo);

      this.ApiService.agregarProducto(productoNuevo).subscribe(
        (response) => {
          console.log('Producto agregado:', response);
          this.mostrarMensajeAlerta('Producto agregado exitosamente', 'success');
          this.cerrarModal();
          this.llenarDataProductos(); // Recargar la tabla
        },
        (error) => {
          console.error('Error al agregar producto:', error);
          this.mostrarMensajeAlerta('Error al agregar el producto', 'error');
        }
      );
    }
  }

  mostrarMensajeAlerta(texto: string, tipo: 'success' | 'error'): void {
    this.mensajeTexto = texto;
    this.mensajeTipo = tipo;
    this.mostrarMensaje = true;

    // Auto-cerrar después de 3 segundos
    setTimeout(() => {
      this.mostrarMensaje = false;
    }, 3000);
  }

  cerrarMensajeAlerta(): void {
    this.mostrarMensaje = false;
  }

  iraproductosvending(): void {
    this.router.navigate(['/productos-vending']);
  }

}
