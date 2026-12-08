// Configuración CORS para Spring Boot
// Agregar esta clase en tu proyecto servicio-productos

package com.tuempresa.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import org.springframework.web.filter.CorsFilter;

import java.util.Arrays;

// ─────────────────────────────────────────────────────────────────────────────
// Para migrar a otra VM, definir las siguientes variables de entorno
// en el contenedor del backend (o en application.properties):
//
//   CORS_ORIGIN_FRONTEND=http://<nueva_ip>:8080
//   CORS_ORIGIN_HOST=http://<nueva_ip>
//
// Estas variables también están declaradas en el archivo .env del frontend.
// ─────────────────────────────────────────────────────────────────────────────
@Configuration
public class CorsConfig {

    @Value("${CORS_ORIGIN_FRONTEND:http://35.209.63.29:8080}")
    private String corsOriginFrontend;

    @Value("${CORS_ORIGIN_HOST:http://35.209.63.29}")
    private String corsOriginHost;

    @Bean
    public CorsFilter corsFilter() {
        CorsConfiguration config = new CorsConfiguration();
        
        // Permitir localhost:4200 (desarrollo) y el dominio de producción.
        // Cambiar la IP sólo en las variables de entorno / .env, no aquí.
        config.setAllowedOrigins(Arrays.asList(
            "http://localhost:4200",
            corsOriginFrontend,
            corsOriginHost
        ));
        
        // Permitir todos los métodos HTTP
        config.setAllowedMethods(Arrays.asList("GET", "POST", "PUT", "DELETE", "OPTIONS"));
        
        // Permitir todos los headers
        config.setAllowedHeaders(Arrays.asList("*"));
        
        // Permitir credenciales
        config.setAllowCredentials(true);
        
        // Aplicar configuración a todas las rutas
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", config);
        
        return new CorsFilter(source);
    }
}
