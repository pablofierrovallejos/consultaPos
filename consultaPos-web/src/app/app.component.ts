import { Component } from '@angular/core';
import { VERSION } from '../environments/version';


@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.css']
})
export class AppComponent {

  /** Versión de la app (generada por scripts/gen-version.js en cada build) */
  readonly appVersion = VERSION;

  title = 'consultaPost';
  counter = 0;
  incrementar():void{
    this.counter++;
  }

}
