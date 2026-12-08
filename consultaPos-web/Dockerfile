# Stage 1: Build
FROM node:16-alpine AS build

# Configurar zona horaria Santiago de Chile
RUN apk add --no-cache tzdata && \
    cp /usr/share/zoneinfo/America/Santiago /etc/localtime && \
    echo "America/Santiago" > /etc/timezone && \
    apk del tzdata

# Directorio donde se mantendran los archivos de la app
WORKDIR /usr/src/app
# Copiar el package.json y el package-lock en nuestro WORKDIR
COPY package*.json ./
# Instalar dependencias
RUN npm install
# Copiar todos los archivos
COPY . .
# Commit de git del build (no hay .git dentro del contexto Docker): docker build --build-arg GIT_SHA=$(git rev-parse --short HEAD)
ARG GIT_SHA=unknown
ENV GIT_SHA=$GIT_SHA
# Construir la aplicacion lista para produccion (prebuild genera version.ts y assets/version.json)
RUN npm run build

# Stage 2
FROM nginx:1.17.1-alpine

# Configurar zona horaria Santiago de Chile
RUN apk add --no-cache tzdata && \
    cp /usr/share/zoneinfo/America/Santiago /etc/localtime && \
    echo "America/Santiago" > /etc/timezone && \
    apk del tzdata

# Copiar desde la "Etapa" build el contenido de la carpeta build/
# dentro del directorio indicado en nginx
COPY --from=build /usr/src/app/dist/consulta-post /usr/share/nginx/html
# Copiar desde la "Etapa" build el contenido de la carpeta la
# configuracion de nginx dentro del directorio indicado en nginx
COPY --from=build /usr/src/app/nginx.conf /etc/nginx/conf.d/default.conf

# Versión visible con: docker inspect <contenedor> --format '{{json .Config.Labels}}'
ARG VERSION=unknown
ARG GIT_SHA=unknown
LABEL org.opencontainers.image.title="servicio-ng-front-vtas" \
      org.opencontainers.image.version=$VERSION \
      org.opencontainers.image.revision=$GIT_SHA

EXPOSE 80
ENTRYPOINT ["nginx","-g","daemon off;"]
#CMD ["npm", "start"]
