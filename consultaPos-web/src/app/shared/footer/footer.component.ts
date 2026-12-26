import { Component } from '@angular/core';
import { VERSION } from '../../../environments/version';

/** Pie de página del panel: marca, versión desplegada y año */
@Component({
  selector: 'app-footer',
  templateUrl: './footer.component.html',
  styleUrls: ['../estilos/ui-base.css', './footer.component.css']
})
export class FooterComponent {
  readonly version = VERSION;
  readonly anio = new Date().getFullYear();
}
