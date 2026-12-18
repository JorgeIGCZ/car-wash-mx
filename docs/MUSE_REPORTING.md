# Consulta financiera desde Muse

Estado (2026-12-17): v1.0 desplegada y autenticada; el usuario ya consulta datos
desde Muse. Ampliación v1.1 preparada y probada localmente para consultar fechas,
capturistas y relaciones; pendiente publicación y actualización del esquema del
conector existente. Conserva la misma credencial y las mismas dos herramientas.

Versión publicada: commit `97c1dd3`, build Hostinger
`01a2866e-74c6-78d4-a0eb-048179037478`. No hubo migraciones pendientes.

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

En el archivo privado `hbuilds/config/.env` de este hosting, guardar el valor
hexadecimal sin comillas: el servidor tomó las comillas literalmente. Después
de normalizarlo, un reinicio no actualizó el valor de la versión publicada;
un nuevo build sí lo hizo. Si se cambia la clave, reconstruir y verificar la
autenticación además de reiniciar. No reconstruir el conjunto de variables con
los valores enmascarados que devuelve la API de Hostinger.

## Qué puede leer

| Reporte | Datos |
| --- | --- |
| `summary` | Cantidad de servicios y egresos, ingresos, comisiones, egresos, ganancia neta, egresos tomados de caja y reembolsables fuera de caja. |
| `income` | Ingresos agrupados por paquete, categoría de servicio, vehículo y forma de pago. |
| `expenses` | Egresos agrupados por concepto, tomado de caja y reembolsable. |
| `commissions` | Comisiones históricas agrupadas por persona, tipo y valor aplicado. |
| `expense_details` | Cada egreso: ID, fecha operativa y de captura, concepto, notas, importe, origen, capturista y socio relacionado. |
| `wash_details` | Cada servicio: fecha, placa, notas, descripción especial, responsable, participantes, paquete, vehículo y comisiones históricas con sus personas. |
| `commission_details` | Cada comisión individual con el servicio, fecha, persona, responsable, paquete y vehículo relacionados. |
| `catalogs` | Personal y socios con rol/estado/porcentaje, paquetes, vehículos, precios, reglas actuales de comisión y mapa de relaciones. |

Los egresos tienen conceptos libres; no existe un catálogo formal de categorías.
Los importes se devuelven como cadenas decimales con dos cifras en MXN.
Los servicios eliminados no se cuentan. Las comisiones se leen de
`WashCommission`, sin recalcularlas con reglas actuales, incluyendo personas
inactivas con histórico.

La ganancia neta es ingresos menos comisiones históricas menos egresos. Los
reembolsos ya están incluidos en los egresos y no se descuentan dos veces.
Estos datos no acreditan que se hayan pagado comisiones o reembolsos ni
representan el saldo de efectivo disponible.

Los reportes de detalle exponen notas operativas y placas para identificar y
analizar los registros, además de sus personas y relaciones. Los resúmenes no
incluyen esos campos. No se devuelven correos, contraseñas, sesiones,
fotografías, videos, enlaces privados ni credenciales de infraestructura.

## Relaciones y filtros de detalle (v1.1)

Todos los detalles requieren `from`/`to` y admiten `limit`/`offset`. Los filtros
se combinan con AND; buscar texto usa coincidencia parcial, no SQL libre.
Los totales y `count` corresponden a todos los resultados filtrados, no solo
a la página devuelta. Los resúmenes anteriores conservan su contrato y no
aceptan filtros de detalle: se rechazan con 400 para evitar totales engañosos.

| Reporte | Filtros opcionales |
| --- | --- |
| `expense_details` | `expenseId`, `createdById`, `partnerId`, `search` en concepto, `takenFromCash`, `reimbursable`. |
| `wash_details` | `washId`, `createdById`, `userId`, `packageId`, `vehicleTypeId`, `paymentType`, `category`, `search` en placa/notas/descripción especial/paquete. |
| `commission_details` | `washId`, `userId`, `createdById`, `packageId`, `vehicleTypeId`, `paymentType`, `category`. |

En la API GET los IDs y `limit`/`offset` se envían como números; los booleanos
son exactamente `true` o `false`. En MCP son números y booleanos JSON.

`Expense.createdBy` es el capturista original; `Expense.partner` es el socio
relacionado con el reembolso. `expenseDate` y `expenseDay` son la fecha operativa;
`createdAt` es la captura. `updatedAt` no identifica al último editor: ese dato
no se guarda. `expenseDay`/`serviceDay` se devuelven como YYYY-MM-DD de CDMX;
los timestamps se devuelven como ISO UTC.

`Wash.createdBy` es el responsable asignado. Un administrativo puede registrar
un servicio a su nombre; el campo no prueba quién operó la captura. La fecha
operativa editable del servicio es `Wash.createdAt`. Participantes y personas
que comisionan se relacionan por separado; puede existir una comisión sin
participación. `netBeforeExpenses` por servicio solo descuenta sus comisiones.

Los catálogos incluyen IDs estables, roles y estados actuales del personal,
`isPartner`, porcentajes de socios, precios y reglas actuales con sus relaciones.
La prioridad de reglas es paquete+vehículo, paquete y categoría; no se usan para
recalcular el histórico. Los nombres y atributos de catálogos son actuales.

`catalogs` admite `limit` (1–100, defecto 100) y `offset`. Cada colección pagina
independientemente con ese mismo par: servicios, vehículos, personal, precios y
reglas. `pagination.more` indica cuáles tienen más datos; seguir
`pagination.nextOffset` hasta `pagination.hasMore=false`. `relationships` explica
las claves foráneas y el significado de cada relación.

Para actualizar un conector existente en Muse, pedirle que vuelva a leer
`tools/list` y actualice los parámetros de `consultar_finanzas` y
`consultar_catalogos_financieros` a la versión 1.1; conservar URL y credencial.
Si usa un adaptador API con enums guardados, debe ampliar también sus valores de
`report`. No necesita una clave nueva ni permisos de escritura.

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
> ambas incluidas, máximo 366 días. report puede ser summary, income, expenses,
> commissions, expense_details, wash_details o commission_details. Para fechas
> individuales y quién capturó un egreso usa expense_details; filtra conceptos
> con search, como publicidad. limit es un entero de 1 a 100 (50 por defecto),
> offset empieza en 0. Para catálogos usa report=catalogs, sin fechas; admite
> limit/offset y devuelve personal, socios, precios, reglas y relaciones. Sigue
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
?from=2026-01-01&to=2026-12-17&report=expense_details&search=publicidad
?from=2026-12-01&to=2026-12-17&report=expense_details&createdById=1&takenFromCash=true
?from=2026-12-01&to=2026-12-17&report=wash_details&userId=1
?from=2026-12-01&to=2026-12-17&report=commission_details&washId=1
?report=catalogs&limit=100&offset=0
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
