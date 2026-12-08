import { Component } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { Router } from '@angular/router';

@Component({
  selector: 'app-energia',
  templateUrl: './energia.component.html',
  styleUrls: ['./energia.component.css']
})
export class EnergiaComponent {
  readonly grafanaGaugesUrl: SafeResourceUrl;


  constructor(
    private router: Router,
    sanitizer: DomSanitizer
  ) {
    this.grafanaGaugesUrl = sanitizer.bypassSecurityTrustResourceUrl(
      '/grafana/d/adl29b6/potencia?from=now-24h&to=now&timezone=browser&refresh=5s&kiosk=true'
    );

  }

  iragastos(): void {
    this.router.navigate(['/gastos']);
  }

  iraenergia(): void {
    this.router.navigate(['/energia']);
  }

  iraproductos(): void {
    this.router.navigate(['/productos']);
  }

  iraventas(): void {
    this.router.navigate(['/home']);
  }

  iraconciliacion(): void {
    this.router.navigate(['/conciliacion']);
  }
}

