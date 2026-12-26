import { Component, EventEmitter, Input, Output } from '@angular/core';
import { Router } from '@angular/router';

/** Página activa del menú (se deduce de la URL si no se indica) */
export type PaginaMenu = 'inicio' | 'productos' | 'ventas' | 'energia' | 'gastos' | 'conciliacion';

interface ItemMenu { id: PaginaMenu; icono: string; texto: string; ruta: string; }

/**
 * Menú superior del panel, compartido por el home y las páginas renovadas.
 * Lo de la derecha (estado en vivo, actualizar, salir…) lo pone cada página con
 * <div derecha>…</div> dentro de <app-topbar>.
 */
@Component({
  selector: 'app-topbar',
  templateUrl: './topbar.component.html',
  styleUrls: ['../estilos/ui-base.css', './topbar.component.css']
})
export class TopbarComponent {
  @Input() activo?: PaginaMenu;
  @Input() subtitulo = 'Panel de ventas';
  /** Si la página lo escucha (el home), "Ventas" abre el panel flotante en vez de navegar */
  @Output() nuevaVenta = new EventEmitter<void>();

  readonly items: ItemMenu[] = [
    { id: 'inicio', icono: 'dashboard', texto: 'Inicio', ruta: '/' },
    { id: 'productos', icono: 'inventory_2', texto: 'Productos', ruta: '/productos' },
    { id: 'ventas', icono: 'point_of_sale', texto: 'Ventas', ruta: '/ingresoventa' },
    { id: 'energia', icono: 'bolt', texto: 'Energía', ruta: '/energia' },
    { id: 'gastos', icono: 'account_balance_wallet', texto: 'Gastos', ruta: '/gastos' },
    { id: 'conciliacion', icono: 'fact_check', texto: 'Conciliación', ruta: '/conciliacion' }
  ];

  constructor(public router: Router) {}

  get paginaActiva(): PaginaMenu | undefined {
    if (this.activo) { return this.activo; }
    const url = this.router.url.split('?')[0];
    if (url === '/' || url === '/home') { return 'inicio'; }
    return this.items.find(i => i.ruta !== '/' && url.startsWith(i.ruta))?.id;
  }

  ir(item: ItemMenu): void {
    if (item.id === 'ventas' && this.nuevaVenta.observed) {
      this.nuevaVenta.emit();
      return;
    }
    this.router.navigate([item.ruta]);
  }
}
