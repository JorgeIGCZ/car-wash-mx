# Consulta financiera desde Muse

Estado: implementado y probado localmente; pendiente despliegue, configuración
de credencial y prueba final desde la cuenta de Muse. No se ha conectado Muse
a los datos de producción.

## Acceso preparado

- MCP: `https://seashell-coyote-471453.hostingersite.com/api/mcp`.
- API de consulta: `https://seashell-coyote-471453.hostingersite.com/api/integrations/finance`.
- Autenticación en ambas rutas: header `Authorization: Bearer <clave>`.
- Variable de servidor: `REPORTING_API_KEY`, aleatoria, de al menos 32 caracteres.
  Vacía o demasiado corta deshabilita la integración (HTTP 503).

La credencial es exclusiva de consultas financieras globales de este negocio.
Solo entregarla al propietario o personal autorizado a ver todos sus ingresos,
egresos y nombres/comisiones del equipo. No representa una sesión ni aplica
los permisos personales de un encargado. No reutilizar contraseñas, llaves R2,
secretos de limpieza ni conexiones de base de datos.

Generar y guardar la clave con un gestor de contraseñas; configurarla como
variable privada en el hosting y como credencial segura del conector. No ponerla
en chats, URLs, archivos versionados, capturas ni variables `NEXT_PUBLIC_*`.
Para revocar acceso, eliminar o cambiar la variable y reiniciar el servidor.

## Qué puede leer

| Reporte | Datos |
| --- | --- |
| `summary` | Cantidad de servicios y egresos, ingresos, comisiones, egresos, ganancia neta, egresos tomados de caja y reembolsables fuera de caja. |
| `income` | Ingresos agrupados por paquete, categoría de servicio, vehículo y forma de pago. |
| `expenses` | Egresos agrupados por concepto, tomado de caja y reembolsable. |
| `commissions` | Comisiones históricas agrupadas por persona, tipo y valor aplicado. |
| `catalogs` | Paquetes/vehículos activos e inactivos y significado de categorías de servicio, formas de pago y tipos de comisión. |

Los egresos tienen conceptos libres; no existe un catálogo formal de categorías.
Los importes se devuelven como cadenas decimales con dos cifras en MXN.
Los servicios eliminados no se cuentan. Las comisiones se leen de
`WashCommission`, sin recalcularlas con reglas actuales, incluyendo personas
inactivas con histórico.

La ganancia neta es ingresos menos comisiones históricas menos egresos. Los
reembolsos ya están incluidos en los egresos y no se descuentan dos veces.
Estos datos no acreditan que se hayan pagado comisiones o reembolsos ni
representan el saldo de efectivo disponible.

No se devuelven correos, contraseñas, sesiones, placas, notas de servicios o
egresos, fotografías, videos, enlaces privados ni credenciales de infraestructura.
Los nombres del equipo y conceptos de egresos sí forman parte del reporte.

## Desplegar y habilitar

1. Desplegar esta revisión en la aplicación Node existente de Hostinger,
   conservando las variables y el procedimiento habitual del sitio. No hay
   cambios de esquema ni migraciones nuevas para esta integración.
2. Configurar `REPORTING_API_KEY` como secreto del servidor y reiniciar la app.
3. Verificar que las rutas respondan 401 sin credencial y 200 con la clave y
   un rango válido. No habilitar acceso anónimo para facilitar la conexión.
4. Conectar Muse y contrastar un día conocido con Administración antes de usar
   los reportes. Si el hosting devuelve 404, la revisión aún no está desplegada.

## Conectar Muse

Meta confirma que Muse permite conectores personalizados para servicios que no
están en su catálogo. Sus guías contemplan documentación de API o MCP, pero no
publican una garantía de compatibilidad de cualquier MCP remoto con cualquier
cuenta de Muse. La compatibilidad final se debe comprobar en la cuenta del usuario.

Fuentes oficiales:
- [Muse para negocios y conectores personalizados](https://about.fb.com/news/2026/09/introducing-muse-small-business/).
- [Guía de conectores: lectura, credenciales y documentación API/MCP](https://platform.muse.ai/docs).

Después del despliegue, pedir a Muse lo siguiente (sin incluir la clave):

> Crea un conector personalizado privado de solo lectura para mi negocio Turbo
> Wash. El MCP remoto está en
> https://seashell-coyote-471453.hostingersite.com/api/mcp y usa Streamable HTTP
> mediante POST, respuestas JSON y autenticación Authorization: Bearer. Ofrece
> consultar_finanzas y consultar_catalogos_financieros. Solicita la clave
> mediante tu almacenamiento seguro de credenciales. Si esta cuenta no admite
> ese MCP con Bearer, configura el conector usando la API GET
> https://seashell-coyote-471453.hostingersite.com/api/integrations/finance con
> el mismo header. Usa from y to como fechas YYYY-MM-DD de Ciudad de México,
> ambas incluidas, máximo 366 días. report puede ser summary, income, expenses
> o commissions. limit es un entero de 1 a 100 (50 por defecto), offset empieza
> en 0. Para catálogos usa únicamente report=catalogs, sin fechas. Sigue
> hasMore y nextOffset para recorrer desgloses; los totales incluyen todo el
> periodo aunque una página solo incluya algunos grupos. Todos los importes
> están en MXN. Confirma la conexión consultando un día que yo elija.

Si Muse no ofrece un flujo seguro para guardar la credencial, detener la
configuración en ese punto. No pegarla en el chat ni sustituir la autenticación
por un secreto en la URL. La API es la alternativa cuando el flujo de MCP no
admite este esquema de autenticación.

Ejemplos de preguntas después de conectar:
- ¿Cuánto ingresó del 1 al 17 de diciembre de 2026 y cuál fue la ganancia neta?
- Desglosa ingresos del periodo por servicio y forma de pago.
- ¿Cuánto generó cada persona en comisiones históricas?
- ¿Qué conceptos concentran más egresos y cuáles salieron de caja?

## Contrato técnico

MCP stateless con SDK oficial, sin OAuth, sin sesiones persistentes y sin SSE.
`initialize`, `tools/list` y `tools/call` usan POST a `/api/mcp`; enviar
`Accept: application/json, text/event-stream` y `Content-Type: application/json`.
Las dos herramientas están anotadas como lectura, sin efectos destructivos.
GET y DELETE devuelven 405 después de autenticar.

La API admite solo GET. Ejemplos de parámetros (la credencial va en el header):

```text
?from=2026-12-01&to=2026-12-17&report=summary
?from=2026-12-01&to=2026-12-17&report=income&limit=50&offset=0
?from=2026-12-01&to=2026-12-17&report=expenses
?from=2026-12-01&to=2026-12-17&report=commissions
?report=catalogs
```

`from`/`to` son obligatorios excepto para catálogos. Se validan fechas reales
entre 2000 y 2099, orden y un máximo de 366 días; los límites se resuelven en
America/Mexico_City, independientemente de la zona del proceso. Los ingresos y
comisiones se atribuyen a `Wash.createdAt`; los egresos, a `Expense.expenseDate`.
`summary` no pagina. `offset` está limitado a 10000; si un desglose alcanza ese
límite, dividir la consulta por fechas para continuar.

La API devuelve 400 ante parámetros inválidos/desconocidos, 401 sin Bearer
válido, 403 ante un Origin de navegador ajeno, 503 si la integración está
deshabilitada o falla la consulta. Los errores de ejecución de herramientas MCP
usan `isError: true`. No hay rate limit de aplicación específico; el hosting
puede aplicar sus propios límites. Todas las respuestas de consulta llevan
`Cache-Control: private, no-store`; no se habilita CORS entre sitios.

Clientes que exijan OAuth por usuario requieren una ampliación de autenticación.
No se ha validado esta revisión con Muse, ChatGPT ni Claude en sus cuentas reales.

## Verificación local

- `npm run test:reporting`: autenticación, fechas y protocolo MCP sin base.
- `npm run test:reporting:integration`: exige una base **desechable y vacía**
  llamada `turbo_reporting_test` en localhost/127.0.0.1. Inserta datos ficticios.
  Nunca usar la base de desarrollo del usuario ni producción para esta suite.
- Ejecutar `npm run lint` y `npm run build` en copia aislada sin `.env*` de
  producción y con `DATABASE_URL` de prueba. El build del proyecto ejecuta
  migraciones: apuntar únicamente a la base temporal.
