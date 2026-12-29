"""Beginner-friendly, executive Spanish business briefs with curated catalog + optional Gemini AI cache."""

from __future__ import annotations

import json
import os
from typing import Any

import httpx

import db

# Curated business briefs in clear, everyday Spanish for all portfolio holdings + major global stocks/ETFs.
CURATED_PROFILES: dict[str, dict[str, Any]] = {
    "AMZN": {
        "tagline": "Gigante del comercio electrónico, envíos rápidos y computación en la nube",
        "business_model": "E-commerce + Nube (AWS) + Publicidad",
        "summary": "Amazon es la tienda en línea más grande de Occidente y, además, el mayor proveedor mundial de servidores en la nube a través de AWS. Aunque es famosa por sus paquetes a domicilio, gran parte de sus ganancias reales provienen de la nube y la publicidad digital.",
        "how_it_makes_money": [
            {"title": "Tienda online y logística", "detail": "Vende productos propios y cobra comisiones y logística a millones de vendedores externos."},
            {"title": "Amazon Web Services (AWS)", "detail": "Renta potencia de cómputo, almacenamiento e inteligencia artificial a empresas de todo el mundo (su motor más rentable)."},
            {"title": "Publicidad y suscripciones Prime", "detail": "Cobra a marcas por aparecer primero en búsquedas y cuotas anuales por envíos rápidos y Prime Video."},
        ],
        "moat": "Su red logística global es casi imposible de igualar en costo y velocidad, y las empresas que alojan sus sistemas en AWS rara vez se cambian por lo complejo que resulta migrar.",
        "risks": [
            "Competencia intensa en nube frente a Microsoft Azure y Google Cloud.",
            "Enormes inversiones anuales en centros de datos de IA que presionan el flujo de caja a corto plazo.",
        ],
    },
    "ASTS": {
        "tagline": "Red espacial de banda ancha celular directa a teléfonos normales",
        "business_model": "Infraestructura satelital de alto crecimiento",
        "summary": "AST SpaceMobile construye una constelación de satélites gigantes diseñados para conectar directamente celulares comunes (4G/5G) sin antenas especiales, eliminando zonas sin señal en mares, montañas y áreas rurales.",
        "how_it_makes_money": [
            {"title": "Alianzas con operadoras telefónicas", "detail": "Se asocia con gigantes como AT&T, Verizon y Vodafone para compartir ingresos cuando sus clientes usan cobertura satelital."},
            {"title": "Contratos gubernamentales y de defensa", "detail": "Presta conectividad satelital de respaldo para comunicaciones críticas."},
        ],
        "moat": "Posee patentes clave de antenas satelitales desplegables de gran tamaño y acuerdos firmados con decenas de operadoras que suman miles de millones de suscriptores potenciales.",
        "risks": [
            "Empresa en etapa temprana y muy volátil: todavía requiere lanzar muchos satélites para generar ingresos masivos.",
            "Competencia directa de Starlink (SpaceX) en conectividad directa al celular.",
        ],
    },
    "AXP": {
        "tagline": "Red premium de tarjetas de crédito, viajes y pagos corporativos",
        "business_model": "Red cerrada de pagos y suscripciones",
        "summary": "American Express emite tarjetas y opera su propia red de pagos enfocada en clientes de alto poder adquisitivo y empresas. A diferencia de Visa, Amex es dueña de toda la relación: tarjeta, red y crédito.",
        "how_it_makes_money": [
            {"title": "Comisiones a comercios", "detail": "Cobra un pequeño porcentaje cada vez que un cliente paga con su tarjeta (su mayor fuente de ingresos)."},
            {"title": "Cuotas anuales de membresía", "detail": "Sus tarjetas Platinum y Gold generan ingresos recurrentes muy estables gracias a sus beneficios de viaje."},
            {"title": "Intereses por financiamiento", "detail": "Gana intereses cuando los tarjetahabientes financian su saldo mensual."},
        ],
        "moat": "Marca aspiracional con clientes de altísimo gasto promedio y menor tasa de morosidad que los bancos tradicionales.",
        "risks": [
            "Si ocurre una recesión fuerte, puede bajar el gasto en viajes y subir el impago de tarjetas.",
            "Competencia de bancos como Chase y Capital One por el segmento premium.",
        ],
    },
    "BKNG": {
        "tagline": "La plataforma líder mundial de reservas de hoteles, vuelos y viajes",
        "business_model": "Intermediario digital con comisiones",
        "summary": "Booking Holdings es dueña de Booking.com, Priceline, Agoda, Kayak y OpenTable. Conecta a millones de viajeros con hoteles, departamentos, aerolíneas y renta de autos en más de 220 países.",
        "how_it_makes_money": [
            {"title": "Comisiones por reserva", "detail": "Cobra entre 10% y 20% a hoteles y anfitriones por cada noche reservada a través de sus plataformas."},
            {"title": "Viajes conectados y pagos", "detail": "Procesa pagos integrados y vende vuelos, autos y seguros en el mismo viaje."},
        ],
        "moat": "Efecto de red global: los viajeros entran porque tiene la mayor oferta de alojamientos (especialmente en Europa), y los hoteles independientes dependen de ella para llenar habitaciones.",
        "risks": [
            "El turismo es sensible a desaceleraciones económicas o conflictos globales.",
            "Dependencia del tráfico de Google y competencia de Airbnb y Expedia.",
        ],
    },
    "CALM": {
        "tagline": "El mayor productor y distribuidor de huevo fresco en Estados Unidos",
        "business_model": "Alimento básico de consumo masivo",
        "summary": "Cal-Maine Foods produce, empaca y distribuye cerca de 1 de cada 5 huevos que se consumen en Estados Unidos, abasteciendo a supermercados como Walmart y cadenas de restaurantes.",
        "how_it_makes_money": [
            {"title": "Venta de huevo convencional", "detail": "Vende grandes volúmenes a supermercados a precios que fluctúan según la oferta y demanda del mercado."},
            {"title": "Huevo de especialidad (libre de jaula y orgánico)", "detail": "Productos con mayor margen y precios más estables que crecen cada año."},
        ],
        "moat": "Escala logística y granjas integradas que le permiten operar con costos más bajos y balance financiero casi sin deuda.",
        "risks": [
            "Negocio cíclico: sus ganancias suben mucho cuando el huevo está caro y bajan cuando abunda la oferta.",
            "Brotes de gripe aviar pueden afectar granjas y costos de alimentación (maíz y soya).",
        ],
    },
    "CSGP": {
        "tagline": "La base de datos y portales líderes del sector inmobiliario",
        "business_model": "Suscripciones de datos + Portales inmobiliarios",
        "summary": "CoStar Group es el 'Bloomberg' de los bienes raíces comerciales (oficinas, naves industriales y locales) y además opera portales masivos como Apartments.com y Homes.com para rentar o comprar vivienda.",
        "how_it_makes_money": [
            {"title": "Suscripciones CoStar", "detail": "Corredores, bancos e inversionistas pagan cuotas mensuales obligatorias para consultar precios, rentas y disponibilidad."},
            {"title": "Anuncios en portales (Apartments.com / LoopNet)", "detail": "Los dueños de edificios y agentes pagan para destacar sus propiedades frente a millones de buscadores."},
        ],
        "moat": "Décadas de investigación propia verificando edificio por edificio crean una base de datos prácticamente imposible de replicar.",
        "risks": [
            "Gasto muy elevado en marketing para posicionar Homes.com frente a Zillow, lo que reduce ganancias a corto plazo.",
            "Tasas de interés altas pueden enfriar las transacciones inmobiliarias.",
        ],
    },
    "DHI": {
        "tagline": "La constructora de viviendas más grande de Estados Unidos",
        "business_model": "Construcción y venta de vivienda",
        "summary": "D.R. Horton construye y vende casas unifamiliares en más de 30 estados de EE. UU., con un enfoque especial en compradores de primera vivienda a precios accesibles.",
        "how_it_makes_money": [
            {"title": "Venta de casas nuevas", "detail": "Desarrolla fraccionamientos y vende viviendas llave en mano con alta rotación de inventario."},
            {"title": "Hipotecas y servicios financieros", "detail": "Origina créditos hipotecarios y seguros de título para sus propios compradores."},
        ],
        "moat": "Su enorme escala le permite negociar mejores precios en materiales, mano de obra y terrenos que constructoras pequeñas.",
        "risks": [
            "Muy sensible a las tasas hipotecarias: cuando suben las tasas, se enfría la demanda o debe ofrecer descuentos.",
            "Aumentos en el costo de terrenos o materiales de construcción.",
        ],
    },
    "DUOL": {
        "tagline": "La app de aprendizaje de idiomas más popular del mundo",
        "business_model": "Suscripciones digitales (Freemium)",
        "summary": "Duolingo enseña más de 40 idiomas (además de matemáticas y música) mediante lecciones cortas estilo videojuego que mantienen a más de 100 millones de personas practicando cada mes.",
        "how_it_makes_money": [
            {"title": "Suscripciones Super y Max", "detail": "Usuarios pagan una cuota mensual o anual para eliminar anuncios, tener vidas infinitas y practicar conversación con IA."},
            {"title": "Publicidad y examen de inglés", "detail": "Muestra anuncios a usuarios gratuitos y cobra por el Duolingo English Test aceptado por miles de universidades."},
        ],
        "moat": "Marca querida con crecimiento orgánico viral (casi sin gastar en anuncios) y millones de datos diarios para mejorar la retención de usuarios.",
        "risks": [
            "Traductores en tiempo real con IA podrían reducir el interés de algunas personas por aprender idiomas.",
            "Valuación exigente que requiere mantener un crecimiento rápido de suscriptores de pago.",
        ],
    },
    "HESAY": {
        "tagline": "La casa francesa de ultra-lujo más exclusiva del mundo (Hermès)",
        "business_model": "Ultra-lujo artesanal con escasez controlada",
        "summary": "Hermès International es la legendaria casa parisina fundada en 1837, creadora de los bolsos Birkin y Kelly, pañuelos de seda, relojería y perfumería. Su producción es artesanal en Francia y la demanda supera siempre a la oferta.",
        "how_it_makes_money": [
            {"title": "Marroquinería y talabartería", "detail": "Sus bolsos hechos a mano generan cerca de la mitad de las ventas con listas de espera permanentes."},
            {"title": "Moda, seda, joyería y perfumes", "detail": "Ropa de lujo, pañuelos, relojes y accesorios que amplían su base de clientes globales."},
        ],
        "moat": "Es probablemente la marca con mayor poder de fijación de precios del planeta: nunca hace rebajas, controla su escasez y sus clientes son ultra-resilientes incluso en crisis económicas.",
        "risks": [
            "Cualquier desaceleración del consumo de lujo en China o Europa puede moderar el crecimiento.",
            "Crecimiento limitado por el ritmo al que pueden entrenar nuevos artesanos de alto nivel.",
        ],
    },
    "INTU": {
        "tagline": "Software indispensable de impuestos y contabilidad (TurboTax y QuickBooks)",
        "business_model": "Software recurrente (SaaS)",
        "summary": "Intuit crea herramientas financieras clave para personas y pequeñas empresas en EE. UU.: TurboTax para declarar impuestos, QuickBooks para contabilidad, Credit Karma y Mailchimp.",
        "how_it_makes_money": [
            {"title": "Suscripciones de QuickBooks y Mailchimp", "detail": "Millones de pymes pagan cuotas mensuales por llevar su facturación, nómina y marketing."},
            {"title": "Declaración de impuestos (TurboTax)", "detail": "Ingresos masivos cada temporada fiscal cobrando por preparar y enviar declaraciones."},
            {"title": "Credit Karma", "detail": "Recibe comisiones de bancos al recomendar tarjetas y préstamos a sus usuarios."},
        ],
        "moat": "Costos de cambio altísimos: una vez que una empresa tiene años de contabilidad y nómina en QuickBooks, casi nunca cambia de proveedor.",
        "risks": [
            "Posibles herramientas gratuitas del gobierno de EE. UU. para declarar impuestos.",
            "Dependencia de la salud económica de las pequeñas empresas.",
        ],
    },
    "ITB": {
        "tagline": "ETF que agrupa a las principales constructoras y proveedores de vivienda de EE. UU.",
        "business_model": "Fondo cotizado (ETF sectorial)",
        "summary": "iShares U.S. Home Construction ETF (ITB) invierte en una canasta de ~45 empresas dedicadas a construir casas y vender materiales de remodelación en EE. UU., como D.R. Horton, Lennar, Home Depot y Lowe's.",
        "how_it_makes_money": [
            {"title": "Diversificación automática en vivienda", "detail": "En lugar de apostar por una sola constructora, te da exposición al crecimiento de todo el sector inmobiliario residencial."},
            {"title": "Apreciación y dividendos", "detail": "Su valor sube conforme crecen las utilidades del sector y reparte pequeños dividendos trimestrales."},
        ],
        "moat": "Se beneficia del déficit estructural de millones de viviendas nuevas que necesita Estados Unidos.",
        "risks": [
            "Muy sensible a subidas en tasas hipotecarias y ciclos de construcción.",
            "Alta concentración: las principales constructoras representan gran parte del fondo.",
        ],
    },
    "LEN": {
        "tagline": "Una de las dos mayores constructoras de vivienda en Estados Unidos",
        "business_model": "Construcción residencial eficiente",
        "summary": "Lennar diseña, construye y vende viviendas accesibles y familiares en las regiones de mayor crecimiento de Estados Unidos, complementando sus ventas con financiamiento hipotecario propio.",
        "how_it_makes_money": [
            {"title": "Construcción y venta de casas", "detail": "Vende decenas de miles de viviendas al año con un modelo estandarizado que acelera tiempos de entrega."},
            {"title": "Servicios hipotecarios y de cierre", "detail": "Ofrece hipotecas y seguros directamente a quienes compran sus casas."},
        ],
        "moat": "Gran escala operativa y estrategia ligera en terrenos (compra opciones de tierra en vez de inmovilizar capital) que protege su rentabilidad.",
        "risks": [
            "Tasas hipotecarias altas obligan a dar incentivos de tasa para mantener el ritmo de ventas.",
            "Sensibilidad al empleo y confianza del consumidor en EE. UU.",
        ],
    },
    "MCD": {
        "tagline": "La marca de comida rápida y franquicias inmobiliarias más icónica del mundo",
        "business_model": "Franquicias + Rentas inmobiliarias",
        "summary": "McDonald's opera más de 40,000 restaurantes en más de 100 países, pero el ~95% son operados por franquiciatarios. En realidad, su negocio principal es cobrar rentas y regalías globales muy estables.",
        "how_it_makes_money": [
            {"title": "Regalías sobre ventas", "detail": "Cobra un porcentaje fijo de las ventas de cada restaurante franquiciado en el mundo."},
            {"title": "Renta de locales", "detail": "McDonald's suele ser dueña o arrendataria maestra del terreno y cobra renta al franquiciatario (márgenes muy altos)."},
        ],
        "moat": "Reconocimiento mundial de marca, ubicaciones inmobiliarias privilegiadas y flujo de efectivo predecible que le ha permitido subir su dividendo por décadas.",
        "risks": [
            "Consumidores más sensibles al precio tras la inflación en comida rápida.",
            "Competencia constante de cadenas locales y nuevas opciones de comida rápida saludable.",
        ],
    },
    "MELI": {
        "tagline": "El ecosistema líder de comercio electrónico y fintech en América Latina",
        "business_model": "Marketplace + Pagos digitales + Créditos",
        "summary": "MercadoLibre es el 'Amazon + PayPal' de Latinoamérica, dominando compras en línea, entregas al día siguiente y finanzas digitales (Mercado Pago) en Brasil, México, Argentina y otros países.",
        "how_it_makes_money": [
            {"title": "Comisiones y envíos (E-commerce)", "detail": "Cobra comisiones por cada producto vendido y tarifas por su red logística Mercado Envíos."},
            {"title": "Mercado Pago y créditos", "detail": "Procesa pagos en tiendas físicas y digitales, ofrece cuentas remuneradas y otorga créditos a usuarios y comercios."},
            {"title": "Publicidad digital (Mercado Ads)", "detail": "Vendedores y marcas pagan por promocionar sus productos dentro de la app."},
        ],
        "moat": "Su red logística propia en Latinoamérica y la integración entre compras y billetera digital crean una barrera enorme frente a competidores extranjeros.",
        "risks": [
            "Exposición a monedas y economías latinoamericanas (Brasil, México, Argentina).",
            "Riesgo de morosidad en su cartera de créditos y competencia de Amazon, Temu y Shopee.",
        ],
    },
    "META": {
        "tagline": "Dueña de Facebook, Instagram y WhatsApp; potencia en publicidad digital e IA",
        "business_model": "Publicidad digital dirigida a escala global",
        "summary": "Meta Platforms conecta a más de 3,200 millones de personas todos los días a través de Instagram, Facebook y WhatsApp. Usa inteligencia artificial avanzada para mostrar anuncios hiper-relevantes.",
        "how_it_makes_money": [
            {"title": "Publicidad en Instagram y Facebook", "detail": "Más del 97% de sus ingresos provienen de millones de negocios y marcas que pagan por anunciarse en sus redes."},
            {"title": "Mensajería empresarial (WhatsApp Business)", "detail": "Cobra a empresas por atención al cliente y ventas directas vía WhatsApp."},
            {"title": "Hardware y realidad aumentada", "detail": "Lentes inteligentes Ray-Ban Meta y visores Quest (apuesta de futuro)."},
        ],
        "moat": "Efecto de red global masivo y algoritmos de IA que generan uno de los mejores retornos publicitarios para pequeñas y grandes empresas.",
        "risks": [
            "Inversiones multimillonarias en infraestructura de IA y Reality Labs que deben rendir frutos.",
            "Regulaciones de privacidad y competencia por la atención frente a TikTok y YouTube.",
        ],
    },
    "MSFT": {
        "tagline": "Gigante mundial del software empresarial, la nube (Azure) y la inteligencia artificial",
        "business_model": "Suscripciones empresariales + Nube",
        "summary": "Microsoft está en el corazón de casi todas las oficinas del planeta con Windows, Office 365 (Excel, Word, Teams), LinkedIn, Xbox y Azure, la segunda mayor plataforma de nube e IA del mundo.",
        "how_it_makes_money": [
            {"title": "Nube inteligente (Azure)", "detail": "Empresas pagan por alojar sus aplicaciones, bases de datos y modelos de inteligencia artificial."},
            {"title": "Productividad (Microsoft 365 y LinkedIn)", "detail": "Suscripciones recurrentes de empresas y personas que pagan cada mes por sus herramientas de trabajo."},
            {"title": "Windows, Xbox y publicidad", "detail": "Licencias de sistema operativo, videojuegos (Game Pass) y buscador Bing."},
        ],
        "moat": "Ecosistema empresarial profundamente arraigado con ingresos altamente recurrentes y una de las posiciones financieras más sólidas del mundo (calificación AAA).",
        "risks": [
            "Fuerte competencia en IA y nube con Amazon (AWS) y Google.",
            "Altísimo gasto de capital en centros de datos para sostener la demanda de IA.",
        ],
    },
    "NFLX": {
        "tagline": "La plataforma líder global de streaming de series, películas y eventos en vivo",
        "business_model": "Suscripciones globales + Publicidad",
        "summary": "Netflix entretiene a cerca de 300 millones de hogares pagando suscripción en más de 190 países, produciendo contenido local y global que domina la conversación cultural.",
        "how_it_makes_money": [
            {"title": "Suscripciones mensuales", "detail": "Cobra cuotas mensuales escalonadas según calidad de video y número de pantallas."},
            {"title": "Plan con anuncios", "detail": "Una suscripción más económica complementada con ingresos de publicidad de alto crecimiento."},
        ],
        "moat": "Escala global inigualable: al dividir el costo de una serie exitosa entre cientos de millones de suscriptores, logra márgenes que sus rivales de streaming apenas alcanzan.",
        "risks": [
            "Necesita invertir miles de millones cada año en contenido nuevo para evitar cancelaciones.",
            "Competencia constante por el tiempo libre frente a YouTube, Disney+, Prime Video y videojuegos.",
        ],
    },
    "NTDOY": {
        "tagline": "Creadora japonesa de Mario, Zelda, Pokémon y consolas Nintendo Switch",
        "business_model": "Propiedad intelectual + Consolas + Videojuegos",
        "summary": "Nintendo es la icónica empresa de entretenimiento de Kioto dueña de las franquicias de videojuegos más queridas de la historia, además de películas, parques temáticos y mercancía.",
        "how_it_makes_money": [
            {"title": "Venta de videojuegos propios y digitales", "detail": "Vende juegos de Mario, Zelda y Animal Crossing a precio completo durante años (margen muy alto)."},
            {"title": "Consolas y suscripciones", "detail": "Vende consolas Nintendo Switch (y su nueva generación) junto con la membresía Nintendo Switch Online."},
            {"title": "Películas, parques y licencias", "detail": "Expande sus personajes al cine y parques de Universal Studios."},
        ],
        "moat": "Un catálogo de personajes atemporales comparable al de Disney, que pasa de padres a hijos generación tras generación.",
        "risks": [
            "Ciclos de transición de consola: las ventas bajan cuando una consola envejece antes de lanzar la siguiente.",
            "Fluctuaciones del yen japonés frente al dólar.",
        ],
    },
    "NU": {
        "tagline": "El banco digital más grande de América Latina (Nubank / Nu)",
        "business_model": "Banca digital de bajo costo y alta escala",
        "summary": "Nu Holdings opera Nubank en Brasil, México y Colombia, ofreciendo tarjetas, cuentas remuneradas, transferencias y créditos 100% desde el celular, sin sucursales físicas y con más de 100 millones de clientes.",
        "how_it_makes_money": [
            {"title": "Intereses de tarjetas y préstamos personales", "detail": "Genera ingresos financieros al prestar de forma selectiva usando modelos de datos."},
            {"title": "Comisiones por uso de tarjeta y servicios", "detail": "Cobra comisiones a comercios cada vez que sus clientes pagan con la tarjeta morada, además de seguros e inversiones."},
        ],
        "moat": "Al no tener sucursales físicas, atender a cada cliente le cuesta una fracción de lo que gastan los bancos tradicionales, con una satisfacción de usuario altísima.",
        "risks": [
            "Riesgo de crédito si aumenta el desempleo o la morosidad en Brasil o México.",
            "Sensibilidad al tipo de cambio del real brasileño y peso mexicano frente al dólar.",
        ],
    },
    "ORCL": {
        "tagline": "Pilar de bases de datos empresariales y proveedor clave de nube para IA",
        "business_model": "Licencias críticas + Nube (OCI)",
        "summary": "Oracle suministra las bases de datos y sistemas administrativos donde operan bancos, aerolíneas, gobiernos y grandes corporaciones, y hoy crece aceleradamente alquilando supercomputadoras en la nube para inteligencia artificial.",
        "how_it_makes_money": [
            {"title": "Oracle Cloud Infrastructure (OCI)", "detail": "Renta centros de datos especializados en IA a grandes tecnológicas y empresas (su segmento de mayor crecimiento)."},
            {"title": "Bases de datos y ERP en la nube", "detail": "Ingresos muy recurrentes por mantenimiento y suscripciones de software corporativo crítico."},
        ],
        "moat": "Sus bases de datos son el 'sistema nervioso' de grandes empresas; reemplazarlas es costoso y riesgoso, lo que asegura renovaciones muy estables.",
        "risks": [
            "Nivel de deuda elevado e inversiones fuertes para construir nuevos centros de datos de IA.",
            "Competencia frente a Amazon AWS, Microsoft Azure y Google Cloud.",
        ],
    },
    "PGR": {
        "tagline": "Aseguradora líder de autos en EE. UU. impulsada por análisis de datos",
        "business_model": "Seguros de auto y hogar + Inversiones",
        "summary": "The Progressive Corporation es una de las mayores aseguradoras de automóviles y propiedades en Estados Unidos, reconocida por usar tecnología y datos de manejo para calcular primas más precisas que sus rivales.",
        "how_it_makes_money": [
            {"title": "Primas de seguros", "detail": "Millones de conductores pagan cuotas mensuales o semestrales; gana dinero manteniendo los siniestros por debajo de lo cobrado."},
            {"title": "Rendimientos de su portafolio de inversión", "detail": "Invierte el dinero de las primas en bonos seguros mientras no se pagan siniestros."},
        ],
        "moat": "Sus algoritmos de fijación de precios y telemática (Snapshot) le permiten atraer mejores conductores y ajustar tarifas más rápido que la competencia.",
        "risks": [
            "Inflación en costos de reparación de autos o tormentas severas pueden elevar temporalmente los reclamos.",
            "Bajas fuertes en tasas de interés reducen el rendimiento de sus bonos.",
        ],
    },
    "RACE": {
        "tagline": "El fabricante italiano de superdeportivos de lujo más exclusivo del mundo",
        "business_model": "Ultra-lujo automotriz con producción limitada",
        "summary": "Ferrari fabrica en Maranello, Italia, autos deportivos de colección con producción estrictamente limitada (~14,000 al año). En bolsa cotiza más como casa de ultra-lujo que como automotriz común.",
        "how_it_makes_money": [
            {"title": "Venta de autos y personalización", "detail": "Vende cada vehículo con años de lista de espera y cobra extras altísimos por personalización a medida."},
            {"title": "Patrocinios, Fórmula 1 y marca", "detail": "Ingresos por la Scuderia Ferrari, museos, licencias y artículos de lujo."},
        ],
        "moat": "Herencia legendaria, escasez deliberada ('siempre vender un auto menos de los que pide el mercado') y una base de clientes coleccionistas repetitivos.",
        "risks": [
            "Transición tecnológica hacia modelos híbridos y su primer Ferrari eléctrico manteniendo la emoción de la marca.",
            "Valuación bursátil exigente que exige ejecución impecable.",
        ],
    },
    "SCHG": {
        "tagline": "ETF de bajo costo con las ~230 grandes empresas de mayor crecimiento de EE. UU.",
        "business_model": "Fondo cotizado (ETF de crecimiento)",
        "summary": "Schwab U.S. Large-Cap Growth ETF (SCHG) te permite ser dueño con una sola compra de las grandes compañías estadounidenses que más crecen, incluyendo Apple, Microsoft, NVIDIA, Amazon, Meta y Eli Lilly.",
        "how_it_makes_money": [
            {"title": "Crecimiento del mercado estadounidense", "detail": "Replica un índice de grandes empresas de crecimiento con una comisión anual bajísima (0.04%)."},
            {"title": "Rebalanceo automático", "detail": "Si una empresa deja de crecer, sale del índice automáticamente y entran las nuevas ganadoras."},
        ],
        "moat": "Comisión ultra baja y diversificación inmediata en las compañías más innovadoras de EE. UU.",
        "risks": [
            "Fuerte peso en tecnología (~45-50%), por lo que suele moverse más que el S&P 500 en correcciones.",
        ],
    },
    "SMH": {
        "tagline": "ETF enfocado en las 25 mayores empresas de semiconductores y chips del mundo",
        "business_model": "Fondo cotizado (ETF de chips e IA)",
        "summary": "VanEck Semiconductor ETF (SMH) agrupa a los fabricantes y diseñadores de los chips que mueven la inteligencia artificial, celulares, autos y centros de datos: NVIDIA, TSMC, Broadcom, ASML y AMD.",
        "how_it_makes_money": [
            {"title": "Exposición a la cadena global de chips", "detail": "Concentra en un solo activo a los líderes de diseño, fabricación y maquinaria de semiconductores."},
        ],
        "moat": "Los semiconductores son el 'petróleo digital' de la economía moderna y las barreras técnicas para fabricarlos son gigantescas.",
        "risks": [
            "Sector históricamente cíclico y más volátil que el promedio del mercado.",
            "Alta concentración en sus principales posiciones (NVIDIA y TSMC) y riesgos geopolíticos en Taiwán.",
        ],
    },
    "SOFI": {
        "tagline": "Banco digital estadounidense todo-en-uno para finanzas personales",
        "business_model": "Fintech / Banco digital + Tecnología bancaria",
        "summary": "SoFi Technologies ofrece desde una sola app cuentas bancarias de alto rendimiento, préstamos, tarjetas, inversión en bolsa y además vende infraestructura tecnológica a otros bancos.",
        "how_it_makes_money": [
            {"title": "Préstamos (personales, estudiantiles e hipotecas)", "detail": "Obtiene margen financiero al captar depósitos de clientes y otorgar créditos a perfiles de buen historial."},
            {"title": "Servicios financieros y plataforma tecnológica", "detail": "Cobra comisiones por tarjetas, inversiones y licencia su tecnología bancaria (Galileo) a otras fintech."},
        ],
        "moat": "Estrategia 'one-stop shop': atrae clientes jóvenes con un producto y les vende varios más con bajo costo de adquisición.",
        "risks": [
            "Sensible a tasas de interés y posible aumento de impagos en créditos personales.",
            "Competencia intensa de bancos digitales y grandes bancos estadounidenses.",
        ],
    },
    "SPGI": {
        "tagline": "Dueña del índice S&P 500 y líder mundial en calificaciones crediticias y datos",
        "business_model": "Peaje financiero indispensable + Datos",
        "summary": "S&P Global califica la solvencia de países y grandes empresas cuando emiten deuda, administra el famoso índice S&P 500 y provee inteligencia de mercados financieros y materias primas (Platts).",
        "how_it_makes_money": [
            {"title": "Calificación de deuda (Ratings)", "detail": "Empresas y gobiernos pagan a S&P cada vez que emiten bonos para obtener el sello que exigen los inversionistas."},
            {"title": "Licencias de índices (S&P 500)", "detail": "Cobra un pequeño porcentaje sobre los billones de dólares invertidos en ETFs que replican sus índices."},
            {"title": "Suscripciones de datos financieros", "detail": "Bancos y analistas pagan suscripciones recurrentes por Capital IQ y datos de energía/commodities."},
        ],
        "moat": "Prácticamente un duopolio regulado global (junto a Moody's): emitir deuda institucional sin su calificación es casi imposible.",
        "risks": [
            "Cuando las empresas emiten menos bonos (por tasas muy altas), disminuyen temporalmente los ingresos de Ratings.",
        ],
    },
    "UNH": {
        "tagline": "La mayor empresa de seguros de salud y servicios médicos de Estados Unidos",
        "business_model": "Seguros de salud + Servicios médicos (Optum)",
        "summary": "UnitedHealth Group combina la mayor aseguradora médica de EE. UU. (UnitedHealthcare) con Optum, una red gigante de clínicas, farmacias, tecnología y análisis de datos de salud.",
        "how_it_makes_money": [
            {"title": "Primas de seguros médicos", "detail": "Empresas, personas y programas gubernamentales (Medicare/Medicaid) pagan cuotas mensuales por cobertura de salud."},
            {"title": "Optum (clínicas, farmacia y datos)", "detail": "Gestiona medicamentos, presta atención médica directa y vende software a hospitales."},
        ],
        "moat": "Escala masiva e integración vertical entre aseguradora y proveedor de salud que le da poder de negociación y eficiencia.",
        "risks": [
            "Cambios regulatorios en Medicare/Medicaid o aumentos inesperados en costos médicos y cirugías.",
            "Escrutinio político constante sobre el sector salud en EE. UU.",
        ],
    },
    "V": {
        "tagline": "La mayor red global de pagos electrónicos (tarjetas de débito y crédito)",
        "business_model": "Peaje digital global de altísimo margen",
        "summary": "Visa NO presta dinero ni emite tarjetas: opera las 'autopistas digitales' que conectan bancos, comercios y consumidores en más de 200 países, procesando cientos de millones de pagos cada día.",
        "how_it_makes_money": [
            {"title": "Comisiones por volumen y transacción", "detail": "Cobra una fracción minúscula cada vez que alguien desliza o acerca una tarjeta Visa en el mundo."},
            {"title": "Pagos internacionales y seguridad", "detail": "Comisiones más altas cuando viajas o compras en otra moneda, más servicios antifraude."},
        ],
        "moat": "Efecto de red global casi insuperable con márgenes operativos superiores al 60% y sin riesgo de que un cliente no pague su tarjeta (ese riesgo es del banco).",
        "risks": [
            "Regulación sobre comisiones de tarjetas en EE. UU. y Europa.",
            "Crecimiento de pagos directos cuenta-a-cuenta (como Pix o transferencias instantáneas).",
        ],
    },
    "VGT": {
        "tagline": "ETF de Vanguard que reúne a más de 300 empresas tecnológicas de EE. UU.",
        "business_model": "Fondo cotizado (ETF tecnológico)",
        "summary": "Vanguard Information Technology ETF (VGT) invierte en prácticamente todo el sector de tecnología de información de EE. UU., liderado por Apple, Microsoft y NVIDIA, con una comisión anual mínima (0.09%).",
        "how_it_makes_money": [
            {"title": "Crecimiento del sector tecnología", "detail": "Captura la innovación en software, semiconductores y hardware estadounidense en un solo instrumento diversificado."},
        ],
        "moat": "Respaldo de Vanguard con costos bajísimos y exposición directa al motor tecnológico mundial.",
        "risks": [
            "Alta concentración: Apple, Microsoft y NVIDIA suelen representar más del 40% del fondo.",
            "No incluye a Alphabet (Google), Meta ni Amazon porque están clasificados en otros sectores.",
        ],
    },
    "VITL": {
        "tagline": "Marca estadounidense líder en huevo y mantequilla de libre pastoreo ético",
        "business_model": "Marca premium de alimentos naturales",
        "summary": "Vital Farms trabaja con cientos de granjas familiares en EE. UU. para producir huevo y mantequilla 'pasture-raised' (gallinas al aire libre), posicionándose como una marca premium con fuerte lealtad en supermercados.",
        "how_it_makes_money": [
            {"title": "Venta de huevo premium de marca", "detail": "Cobra precios significativamente mayores al huevo común gracias a su marca, trazabilidad y estándares de bienestar animal."},
            {"title": "Expansión en lácteos y distribución", "detail": "Crece sumando más tiendas (Whole Foods, Target, Kroger) y vendiendo mantequilla de libre pastoreo."},
        ],
        "moat": "Marca diferenciada y transparente que convierte un producto básico en un bien de consumo con precios mucho más estables que el huevo genérico.",
        "risks": [
            "Si las familias recortan gastos en el supermercado, podrían migrar a marcas más baratas.",
            "Dependencia de su red de granjas asociadas y costos de alimento orgánico.",
        ],
    },
    "WM": {
        "tagline": "Líder absoluto en recolección, rellenos sanitarios y reciclaje en Norteamérica",
        "business_model": "Servicio esencial recurrente con contratos largos",
        "summary": "Waste Management (WM) recolecta, transporta, recicla y gestiona residuos de millones de hogares, empresas y hospitales en EE. UU. y Canadá, además de generar energía renovable del gas de sus vertederos.",
        "how_it_makes_money": [
            {"title": "Contratos recurrentes de recolección", "detail": "Ciudades y negocios pagan cuotas mensuales constantes sin importar si la economía sube o baja."},
            {"title": "Rellenos sanitarios propios y reciclaje", "detail": "Cobra a terceros por depositar residuos en sus sitios autorizados y vende materiales reciclados y biogás."},
        ],
        "moat": "Posee la mayor red de vertederos con permisos ambientales en Norteamérica: nadie quiere un basurero nuevo cerca, por lo que sus activos son casi irreemplazables.",
        "risks": [
            "Inflación en salarios de choferes, combustible y mantenimiento de flotillas.",
            "Crecimiento estable pero moderado frente a empresas tecnológicas.",
        ],
    },
    # Extra popular stocks users frequently search or compare
    "AAPL": {
        "tagline": "Creadora del iPhone, Mac y un ecosistema de servicios con más de 2,200 millones de dispositivos",
        "business_model": "Hardware premium + Servicios recurrentes",
        "summary": "Apple diseña dispositivos icónicos (iPhone, iPad, Mac, Apple Watch) profundamente integrados con servicios digitales de altísimo margen como App Store, iCloud, Apple Pay y Apple Music.",
        "how_it_makes_money": [
            {"title": "Venta de dispositivos", "detail": "El iPhone sigue siendo su mayor fuente de ingresos junto con Mac, iPad y wearables."},
            {"title": "Servicios digitales", "detail": "Suscripciones, comisiones de la App Store y licencias (crecen rápido y tienen márgenes muy altos)."},
        ],
        "moat": "Fidelidad extraordinaria al ecosistema: quien usa iPhone, AirPods, Watch e iCloud rara vez se cambia a otra marca.",
        "risks": [
            "Dependencia de manufactura y ventas en China.",
            "Ciclos más largos de renovación de teléfonos y regulación sobre la App Store.",
        ],
    },
    "NVDA": {
        "tagline": "El motor mundial de los chips de inteligencia artificial y centros de datos",
        "business_model": "Semiconductores + Plataforma de software (CUDA)",
        "summary": "NVIDIA diseña las tarjetas gráficas (GPU) y sistemas completos que entrenan y ejecutan prácticamente todos los grandes modelos de inteligencia artificial del planeta, además de videojuegos y autos autónomos.",
        "how_it_makes_money": [
            {"title": "Centros de datos e IA", "detail": "Vende chips y racks completos a Microsoft, Meta, Amazon, Google y gobiernos (más del 80% de sus ventas)."},
            {"title": "Videojuegos y visualización profesional", "detail": "Tarjetas gráficas GeForce para gamers y estaciones de trabajo."},
        ],
        "moat": "Su plataforma de software CUDA lleva casi 20 años siendo el estándar de los programadores de IA, creando un ecosistema muy difícil de sustituir.",
        "risks": [
            "Alta dependencia del gasto de capital de unas pocas grandes tecnológicas.",
            "Competencia de chips propios diseñados por Google, Amazon y AMD.",
        ],
    },
    "GOOGL": {
        "tagline": "Dueña de Google, YouTube, Android y Google Cloud",
        "business_model": "Publicidad digital + Nube + IA",
        "summary": "Alphabet es la casa matriz de Google: domina las búsquedas en internet, el video online (YouTube), el sistema operativo Android y compite fuerte en nube (Google Cloud) e inteligencia artificial (Gemini).",
        "how_it_makes_money": [
            {"title": "Publicidad en Google Search y YouTube", "detail": "Anunciantes pagan por aparecer cuando millones de personas buscan productos o ven videos."},
            {"title": "Google Cloud y suscripciones", "detail": "Servicios en la nube para empresas, Google Workspace y suscripciones de YouTube Premium."},
        ],
        "moat": "Hábito diario global en búsquedas y YouTube, infraestructura propia de IA y una caja financiera gigantesca.",
        "risks": [
            "Cambios en la forma de buscar información por asistentes de IA.",
            "Demandas antimonopolio en Estados Unidos y Europa.",
        ],
    },
    "GOOG": {
        "tagline": "Dueña de Google, YouTube, Android y Google Cloud",
        "business_model": "Publicidad digital + Nube + IA",
        "summary": "Alphabet (acciones Clase C, sin voto) representa exactamente el mismo negocio que GOOGL: Google Search, YouTube, Android, Google Cloud y Gemini.",
        "how_it_makes_money": [
            {"title": "Publicidad en Google Search y YouTube", "detail": "Anunciantes pagan por aparecer cuando millones de personas buscan productos o ven videos."},
            {"title": "Google Cloud y suscripciones", "detail": "Servicios en la nube para empresas, Google Workspace y YouTube Premium."},
        ],
        "moat": "Hábito diario global en búsquedas y YouTube, infraestructura propia de IA y una caja financiera gigantesca.",
        "risks": [
            "Cambios en la forma de buscar información por asistentes de IA.",
            "Demandas antimonopolio en Estados Unidos y Europa.",
        ],
    },
    "KKR": {
        "tagline": "Uno de los mayores gestores globales de capital privado, crédito e infraestructura",
        "business_model": "Gestión de activos alternativos + Seguros",
        "summary": "KKR & Co. administra cientos de miles de millones de dólares de fondos de pensiones e inversionistas institucionales, comprando empresas privadas, infraestructura, bienes raíces y gestionando seguros (Global Atlantic).",
        "how_it_makes_money": [
            {"title": "Comisiones por administración", "detail": "Cobra comisiones anuales estables sobre el enorme capital que administra a largo plazo."},
            {"title": "Participación en ganancias (Carry) y seguros", "detail": "Gana un porcentaje de las utilidades cuando vende empresas exitosas y genera flujo constante con Global Atlantic."},
        ],
        "moat": "Reputación institucional de casi 50 años, capital permanente difícil de retirar y acceso a tratos privados fuera del alcance de inversionistas pequeños.",
        "risks": [
            "Tasas de interés altas encarecen la compra apalancada de empresas y pueden retrasar salidas a bolsa.",
            "Sensibilidad a ciclos del mercado de crédito privado.",
        ],
    },
    "TSLA": {
        "tagline": "Líder en autos eléctricos, baterías de almacenamiento e IA autónoma",
        "business_model": "Automotriz eléctrica + Energía + Software",
        "summary": "Tesla fabrica vehículos eléctricos a gran escala, opera la mayor red de cargadores rápidos, instala baterías gigantes para redes eléctricas (Megapack) y desarrolla conducción autónoma y robótica.",
        "how_it_makes_money": [
            {"title": "Venta de vehículos eléctricos", "detail": "Model Y, Model 3 y Cybertruck vendidos directamente al consumidor sin concesionarios."},
            {"title": "Almacenamiento de energía y software", "detail": "Sistemas de baterías Megapack de rápido crecimiento y suscripciones de conducción asistida (FSD)."},
        ],
        "moat": "Integración vertical de software, baterías y red de carga, además de una marca global con enorme reconocimiento.",
        "risks": [
            "Guerra de precios en autos eléctricos frente a fabricantes chinos (BYD) y tradicionales.",
            "Valuación muy dependiente del éxito futuro en robotaxis y robótica.",
        ],
    },
    "VOO": {
        "tagline": "ETF de Vanguard que invierte en las 500 empresas más grandes de Estados Unidos",
        "business_model": "Fondo indexado diversificado (S&P 500)",
        "summary": "Vanguard S&P 500 ETF (VOO) replica el índice S&P 500, dándote propiedad fraccionada de las 500 mayores compañías estadounidenses con una comisión casi nula (0.03% anual).",
        "how_it_makes_money": [
            {"title": "Crecimiento combinado + dividendos", "detail": "Captura el avance histórico de la economía corporativa de EE. UU. y reparte dividendos trimestrales."},
        ],
        "moat": "Es el estándar mundial de inversión pasiva de largo plazo por su bajísimo costo y renovación automática de ganadoras.",
        "risks": [
            "Sube y baja con el mercado estadounidense en su conjunto; requiere horizonte de largo plazo.",
        ],
    },
    "QQQ": {
        "tagline": "ETF con las 100 empresas no financieras más grandes del NASDAQ",
        "business_model": "Fondo indexado (NASDAQ-100)",
        "summary": "Invesco QQQ agrupa a las 100 compañías más grandes listadas en el NASDAQ, concentrando a los líderes de innovación, tecnología y consumo digital de Estados Unidos.",
        "how_it_makes_money": [
            {"title": "Apreciación del índice NASDAQ-100", "detail": "Se beneficia directamente del crecimiento de gigantes como Apple, Microsoft, NVIDIA, Amazon, Meta y Costco."},
        ],
        "moat": "Liquidez masiva y exposición directa a las empresas más innovadoras del planeta.",
        "risks": [
            "Mayor volatilidad que el S&P 500 por su alta concentración en tecnología.",
        ],
    },
    "TSM": {
        "tagline": "El fabricante de chips avanzados más importante del mundo (TSMC)",
        "business_model": "Fundición exclusiva de semiconductores",
        "summary": "Taiwan Semiconductor Manufacturing Company fabrica los procesadores más avanzados del planeta por encargo para Apple, NVIDIA, AMD y Qualcomm, sin competir contra sus propios clientes.",
        "how_it_makes_money": [
            {"title": "Fabricación de obleas de silicio", "detail": "Cobra por producir los chips de última generación (3nm/2nm) que casi nadie más sabe fabricar a escala."},
        ],
        "moat": "Liderazgo tecnológico indiscutible en fabricación avanzada y décadas de confianza con las mayores tecnológicas del mundo.",
        "risks": [
            "Concentración de fábricas en Taiwán y tensiones geopolíticas en la región.",
            "Inversiones enormes cada año en nuevas plantas y maquinaria.",
        ],
    },
    "ASML": {
        "tagline": "Monopolio mundial en las máquinas que fabrican los chips más avanzados",
        "business_model": "Maquinaria tecnológica única + Servicio",
        "summary": "ASML (Países Bajos) es la única empresa en el planeta capaz de fabricar máquinas de litografía ultravioleta extrema (EUV), indispensables para producir los chips de iPhones e inteligencia artificial.",
        "how_it_makes_money": [
            {"title": "Venta de sistemas de litografía", "detail": "Cada máquina avanzada cuesta más de 200 millones de dólares y se vende a TSMC, Intel y Samsung."},
            {"title": "Mantenimiento y actualizaciones", "detail": "Ingresos recurrentes dando servicio a las máquinas ya instaladas durante décadas."},
        ],
        "moat": "Monopolio tecnológico real en EUV respaldado por miles de patentes y una cadena de proveedores única.",
        "risks": [
            "Restricciones gubernamentales a exportaciones hacia China.",
            "Pedidos concentrados en muy pocos clientes gigantes.",
        ],
    },
}


def _extract_json_object(text: str) -> dict[str, Any] | None:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.strip("`").strip()
        if cleaned.lower().startswith("json"):
            cleaned = cleaned[4:].strip()
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            try:
                parsed = json.loads(cleaned[start : end + 1])
                return parsed if isinstance(parsed, dict) else None
            except Exception:
                return None
        return None


def _generate_with_gemini(symbol: str, quote_meta: dict[str, Any]) -> dict[str, Any] | None:
    """Optionally generate a structured Spanish business brief using Gemini Free API."""
    api_key = os.environ.get("GEMINI_API_KEY", "").strip().strip('"').strip("'")
    if not api_key:
        return None

    name = quote_meta.get("name") or symbol
    sector = quote_meta.get("sector") or "Desconocido"
    country = quote_meta.get("country") or "Desconocido"
    qtype = quote_meta.get("quote_type") or "EQUITY"

    prompt = (
        f"Actúa como un asesor financiero que explica negocios en español claro, sencillo y profesional "
        f"a una persona que NO sabe de bolsa.\n"
        f"Analiza el activo: ticker={symbol}, nombre={name}, tipo={qtype}, sector={sector}, país={country}.\n"
        f"Devuelve EXCLUSIVAMENTE un JSON válido (sin markdown ni texto extra) con estas claves exactas:\n"
        f'{{\n'
        f'  "tagline": "Frase corta de 1 línea explicando qué es (máx 110 caracteres)",\n'
        f'  "business_model": "Etiqueta corta del modelo de negocio (máx 45 caracteres)",\n'
        f'  "summary": "Explicación clara de 2 a 3 oraciones sin jerga financiera sobre qué hace la empresa o ETF.",\n'
        f'  "how_it_makes_money": [\n'
        f'    {{"title": "Fuente 1", "detail": "Explicación sencilla en 1 oración"}},\n'
        f'    {{"title": "Fuente 2", "detail": "Explicación sencilla en 1 oración"}}\n'
        f'  ],\n'
        f'  "moat": "1 o 2 oraciones explicando por qué es fuerte o difícil de copiar.",\n'
        f'  "risks": ["Riesgo principal 1 en lenguaje simple", "Riesgo principal 2 en lenguaje simple"]\n'
        f'}}'
    )

    from earnings_ai import _discover_gemini_models

    models = _discover_gemini_models(api_key)
    for model in models:
        try:
            gen_cfg: dict[str, Any] = {
                "temperature": 0.3,
                "responseMimeType": "application/json",
            }
            if model.startswith("gemini-2.5"):
                gen_cfg["thinkingConfig"] = {"thinkingBudget": 0}
            resp = httpx.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                headers={"x-goog-api-key": api_key, "Content-Type": "application/json"},
                json={
                    "contents": [{"parts": [{"text": prompt}]}],
                    "generationConfig": gen_cfg,
                },
                timeout=18.0,
            )
            if resp.status_code != 200:
                print(f"[gemini] {model} failed HTTP {resp.status_code}: {resp.text[:250]}")
                continue
            candidates = resp.json().get("candidates") or []
            if not candidates:
                continue
            parts = candidates[0].get("content", {}).get("parts", [])
            text = "\n".join(
                str(p.get("text", "")) for p in parts if isinstance(p, dict) and p.get("text") and not p.get("thought")
            )
            parsed = _extract_json_object(text)
            if not parsed or not parsed.get("summary"):
                continue

            how_list = parsed.get("how_it_makes_money") or []
            clean_how = [
                {
                    "title": str(item.get("title", "")).strip(),
                    "detail": str(item.get("detail", "")).strip(),
                }
                for item in how_list
                if isinstance(item, dict) and item.get("title") and item.get("detail")
            ][:4]
            risks = [str(r).strip() for r in (parsed.get("risks") or []) if str(r).strip()][:3]

            return {
                "tagline": str(parsed.get("tagline") or name).strip(),
                "business_model": str(parsed.get("business_model") or sector).strip(),
                "summary": str(parsed.get("summary") or "").strip(),
                "how_it_makes_money": clean_how,
                "moat": str(parsed.get("moat") or "").strip(),
                "risks": risks,
            }
        except Exception as exc:
            print(f"[gemini] {model} exception: {exc}")
            continue
    return None


def _build_fallback_profile(symbol: str, quote_meta: dict[str, Any]) -> dict[str, Any]:
    name = quote_meta.get("name") or symbol
    sector = quote_meta.get("sector") or "Mercado global"
    country = quote_meta.get("country") or ""
    qtype = (quote_meta.get("quote_type") or "EQUITY").upper()
    is_etf = qtype == "ETF"

    loc_text = f" con sede en {country}" if country else ""
    if is_etf:
        tagline = f"Fondo cotizado (ETF) en el sector {sector}"
        summary = (
            f"{name} ({symbol}) es un fondo cotizado en bolsa (ETF) que agrupa múltiples activos "
            f"en una sola inversión para facilitar la diversificación automática."
        )
        how = [
            {
                "title": "Rendimiento del conjunto de activos",
                "detail": "Su valor sube o baja según el desempeño combinado de las empresas que componen el fondo.",
            }
        ]
        moat = "Permite diversificar en varias empresas con una sola operación y bajo esfuerzo de gestión."
        risks = [
            "Su valor fluctúa con el mercado o sector que replica.",
            "Revisa siempre la concentración en sus principales posiciones.",
        ]
    else:
        tagline = f"Empresa pública del sector {sector}{loc_text}"
        summary = (
            f"{name} ({symbol}) es una compañía que cotiza en bolsa dentro del sector {sector}{loc_text}. "
            f"Aún no cuenta con una ficha detallada precargada; puedes activar fichas automáticas con IA agregando una GEMINI_API_KEY gratuita en Render."
        )
        how = [
            {
                "title": f"Operaciones en {sector}",
                "detail": "Genera ingresos a través de sus productos y servicios principales dentro de su industria.",
            }
        ]
        moat = "Su posición competitiva depende de su participación de mercado, marca y eficiencia operativa."
        risks = [
            "Competencia dentro de su industria y cambios en el ciclo económico.",
            "Variaciones en resultados trimestrales y tasas de interés.",
        ]

    return {
        "tagline": tagline,
        "business_model": "ETF diversificado" if is_etf else sector,
        "summary": summary,
        "how_it_makes_money": how,
        "moat": moat,
        "risks": risks,
    }


def get_or_generate_profile(symbol: str, quote_meta: dict[str, Any]) -> dict[str, Any]:
    """Hybrid resolution: 1) Curated catalog -> 2) Neon/SQLite AI cache -> 3) Gemini API -> 4) Fallback."""
    clean_sym = symbol.upper().strip()
    base_meta = {
        "symbol": clean_sym,
        "name": quote_meta.get("name") or clean_sym,
        "country": quote_meta.get("country") or "",
        "sector": quote_meta.get("sector") or "Otros",
        "quote_type": (quote_meta.get("quote_type") or "EQUITY").upper(),
        "website_domain": quote_meta.get("website_domain") or "",
    }

    # 1. Instant curated editorial brief
    if clean_sym in CURATED_PROFILES:
        return {
            **base_meta,
            **CURATED_PROFILES[clean_sym],
            "source": "curated",
        }

    # 2. Permanent DB cache (Neon Postgres / SQLite)
    cached = db.get_cached_company_profile(clean_sym)
    if cached:
        return {**base_meta, **cached}

    # 3. Optional Gemini AI generation + save permanently to DB
    ai_generated = _generate_with_gemini(clean_sym, base_meta)
    if ai_generated:
        db.save_cached_company_profile(clean_sym, ai_generated, source="ai")
        return {
            **base_meta,
            **ai_generated,
            "source": "ai",
        }

    # 4. Clean fallback
    return {
        **base_meta,
        **_build_fallback_profile(clean_sym, base_meta),
        "source": "fallback",
    }


def ask_about_company(
    symbol: str,
    quote_meta: dict[str, Any],
    question: str,
    history: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    """Answer any user question about a company/ETF in clear, friendly Spanish."""
    api_key = os.environ.get("GEMINI_API_KEY", "").strip().strip('"').strip("'")
    if not api_key:
        return {
            "answer": "Para usar el chat con IA necesitas tener configurada la variable GEMINI_API_KEY en Render.",
            "ok": False,
        }

    clean_q = question.strip()
    if not clean_q:
        return {"answer": "Escribe una pregunta para ayudarte.", "ok": False}

    profile = get_or_generate_profile(symbol, quote_meta)
    system_context = (
        f"Eres un asesor financiero paciente, amable y muy claro explicando en español a alguien que está aprendiendo a invertir.\n"
        f"Responde preguntas sobre el activo {profile.get('symbol')} ({profile.get('name')}), sector {profile.get('sector')}, país {profile.get('country')}.\n"
        f"Contexto del negocio: {profile.get('summary')}\n"
        f"Ventaja competitiva: {profile.get('moat')}\n"
        f"Riesgos principales: {', '.join(profile.get('risks') or [])}\n"
        f"Reglas:\n"
        f"- Responde directo a lo que pregunta la persona, sin jerga innecesaria (si usas un término como P/E o dividendo, explícalo en 5 palabras).\n"
        f"- Usa ejemplos cotidianos cuando ayude a entender cómo gana dinero o por qué sube/baja.\n"
        f"- Sé honesto sobre los riesgos y aclara que es información educativa, no recomendación personalizada de compra."
    )

    contents: list[dict[str, Any]] = [
        {"role": "user", "parts": [{"text": system_context}]},
        {"role": "model", "parts": [{"text": f"Entendido. Estoy listo para responder cualquier duda sobre {profile.get('symbol')} de forma clara y sencilla."}]},
    ]
    for msg in (history or [])[-8:]:
        role = "model" if msg.get("role") == "assistant" else "user"
        txt = str(msg.get("content") or "").strip()
        if txt:
            contents.append({"role": role, "parts": [{"text": txt}]})
    contents.append({"role": "user", "parts": [{"text": clean_q}]})

    from earnings_ai import _discover_gemini_models

    models = _discover_gemini_models(api_key)
    for model in models:
        try:
            gen_cfg: dict[str, Any] = {"temperature": 0.45}
            if "2.5" in model or "gemini-3" in model:
                gen_cfg["thinkingConfig"] = {"thinkingBudget": 0}
            resp = httpx.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                headers={"x-goog-api-key": api_key, "Content-Type": "application/json"},
                json={"contents": contents, "generationConfig": gen_cfg},
                timeout=20.0,
            )
            if resp.status_code != 200:
                continue
            candidates = resp.json().get("candidates") or []
            if not candidates:
                continue
            parts = candidates[0].get("content", {}).get("parts", [])
            answer = "\n".join(
                str(p.get("text", ""))
                for p in parts
                if isinstance(p, dict) and p.get("text") and not p.get("thought")
            ).strip()
            if answer:
                return {"answer": answer, "ok": True, "model": model}
        except Exception:
            continue

    return {
        "answer": "No pude conectar con Gemini en este momento. Intenta de nuevo en unos segundos.",
        "ok": False,
    }
