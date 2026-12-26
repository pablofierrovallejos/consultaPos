import { Component, Input } from '@angular/core';
import { Router } from '@angular/router';

/** Página activa del menú (se deduce de la URL si no se indica) */
export type PaginaMenu = 'ventas' | 'productos' | 'energia' | 'gastos' | 'conciliacion';

interface ItemMenu { id: PaginaMenu; icono: string; texto: string; ruta: string; }

/**
 * Menú superior del panel, compartido por el home y las páginas renovadas.
 * "Ventas" es la página de inicio (el panel de ventas); una venta nueva se ingresa solo con el
 * botón "Nueva venta" de esa página (panel flotante), no tiene página propia.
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
  readonly items: ItemMenu[] = [
    { id: 'ventas', icono: 'point_of_sale', texto: 'Ventas', ruta: '/' },
    { id: 'productos', icono: 'inventory_2', texto: 'Productos', ruta: '/productos' },
    { id: 'energia', icono: 'bolt', texto: 'Energía', ruta: '/energia' },
    { id: 'gastos', icono: 'account_balance_wallet', texto: 'Gastos', ruta: '/gastos' },
    { id: 'conciliacion', icono: 'fact_check', texto: 'Conciliación', ruta: '/conciliacion' }
  ];

  constructor(public router: Router) {}

  get paginaActiva(): PaginaMenu | undefined {
    if (this.activo) { return this.activo; }
    const url = this.router.url.split('?')[0];
    if (url === '/' || url === '/home') { return 'ventas'; }
    return this.items.find(i => i.ruta !== '/' && url.startsWith(i.ruta))?.id;
  }

  ir(item: ItemMenu): void {
    this.router.navigate([item.ruta]);
  }
}
