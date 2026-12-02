import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Speech from 'expo-speech';
import { Accelerometer, LightSensor } from 'expo-sensors';
import { scheduleOnRN } from 'react-native-worklets';
import {
  OpenCV, Mat, DataTypes, MatVector, PointVector, Size,
  ColorConversionCodes, RetrievalModes, ContourApproximationModes,
  MorphShapes, MorphTypes, ThresholdTypes,
} from 'react-native-fast-opencv';
import {
  CommonResolutions, useCameraDevice, useCameraPermission, usePhotoOutput,
} from 'react-native-vision-camera';
import { SkiaCamera } from 'react-native-vision-camera-skia';
import { useResizer, type GPUFrame } from 'react-native-vision-camera-resizer';
import { speakText, vibratePulse } from '../services/ttsService';

// La foto se obtiene en 4:3. El análisis también usa ese encuadre, rotado a vertical,
// para que el detector no obligue a alejar el celular por analizar un cuadro más angosto.
const W = 240;
const H = 320;

// true = muestra un cartel verde con datos de diagnóstico sobre la cámara.
const DEBUG_VISUAL = false;
const MIN_AREA = 0.2 * W * H;    // hoja lista: ocupa al menos el 20% del cuadro
const MIN_LEJOS = 0.05 * W * H;  // hoja pequeña pero reconocible: indicar acercar
const MAX_AREA = 0.92 * W * H;  // descarta contornos que prácticamente cubren todo el cuadro
const MARGEN = 6;
const CAPTURA_RAPIDA_MS = 1500;  // dispara la foto 1,5 s después de confirmar la hoja

// Guía de distancia por brillo: el papel suele ser más claro que la mesa.
// No depende de ver el borde de la hoja, que es justo lo que falla de muy cerca o muy lejos.
const PAPEL_CERCA_CUATRO = 0.5;   // zona clara que se sale por los 4 bordes y cubre ≥50% → alejar
const PAPEL_CERCA_TRES = 0.8;     // o que se sale por 3 bordes y cubre ≥80% (no pisa la guía lateral)
const PAPEL_LEJOS_MIN = 0.015;    // mancha clara desde el 1,5% del cuadro → puede indicar acercar
const PAPEL_RELLENO_MIN = 0.75;   // la mancha debe llenar su rectángulo mínimo (forma de hoja)
const PAPEL_RATIO_MIN = 1.05;     // proporción lado largo / lado corto aceptada para la mancha
const PAPEL_RATIO_MAX = 2.0;
const KERNEL_PAPEL = 9;           // cierre morfológico que "tapa" las letras dentro del papel
const TEXTO_ALEJAR = 'Alejate un poco';
const TEXTO_ACERCAR = 'Acercate un poco';
// Si después del aviso de distancia todavía no hay foto, se insiste para que
// el movimiento sea continuo en vez de esperar varios segundos en silencio.
const TEXTO_ALEJAR_MAS = 'Alejate un poco más';
const TEXTO_ACERCAR_MAS = 'Acercate un poco más';
const PAUSA_DISTANCIA_MS = 1000; // silencio tras terminar de hablar antes de insistir

// Guía hacia adelante / atrás: la hoja se sale por arriba o por abajo del cuadro.
// El cuadro de análisis está invertido respecto de la realidad (por eso la guía
// lateral también lo está). Si esta indicación sale al revés, cambiar a false.
const INVERTIR_VERTICAL = true;
const VERTICAL_AREA_MIN = 0.08;       // la zona clara debe ocupar al menos el 8% del cuadro
const VERTICAL_ANCHO_MIN = 0.25 * W;  // y ser ancha: un renglón de texto suelto no alcanza
const TEXTO_ADELANTE = 'Mové el celular hacia adelante, de a poco';
const TEXTO_ATRAS = 'Mové el celular hacia atrás, hacia vos, de a poco';

// Inclinación: el celular debe estar paralelo a la mesa para que la hoja no se deforme.
const INCLINACION_MAX = 25; // grados: a partir de acá se avisa
const INCLINACION_OK = 15;  // y se deja de avisar recién por debajo de esto (evita idas y vueltas)
const TEXTO_INCLINADO = 'Poné el celular derecho, paralelo a la mesa';

// Vibración de cercanía: mientras el celular está demasiado cerca vibra en pulsos,
// más seguidos cuanto más cerca, y se espacian a medida que se aleja hasta parar.
const VIBRAR_DESDE_MS = 300;             // cercanía sostenida antes de empezar a vibrar
const VIBRACION_PULSO_MS = 40;
const VIBRACION_INTERVALO_LENTO = 700;   // apenas demasiado cerca
const VIBRACION_INTERVALO_RAPIDO = 150;  // muy cerca

// Linterna: nunca se prende sola. Con poca luz se OFRECE una vez, y la usuaria
// decide con un doble toque en la pantalla (que también la apaga).
const LUZ_BAJA_LUX = 40;
const LUZ_BAJA_SOSTENIDA_MS = 2000;
const DOBLE_TOQUE_MS = 400;
const TEXTO_OFRECER_LINTERNA = 'Hay poca luz. Si querés prender la linterna, tocá dos veces la pantalla.';

// Estados de guía: 2 alejar, 3 acercar, 4 y 5 laterales, 6 inclinado, 7 adelante, 8 atrás.
const EST_INCLINADO = 6;
const EST_ADELANTE = 7;
const EST_ATRAS = 8;

// Se recuerdan durante la sesión, aunque se saquen varias fotos seguidas:
// la oferta de linterna no se repite, y si la prendió queda prendida.
let linternaOfrecida = false;
let linternaPreferida = false;

// Recorte tolerado: permite que falte una pequeña parte de la hoja en el borde.
const CLIP_MAX = 0.06;

// Para dar indicaciones de distancia, el contorno debe parecerse a una hoja A4.
// Se reutiliza el rango de proporciones que ya aceptaba el detector de recortes.
const RATIO_HOJA_MIN = 1.15;
const RATIO_HOJA_MAX = 1.65;
// Evita confundir una línea o texto disperso con la superficie de una hoja.
const RELLENO_HOJA_MIN = 0.55;

// Si se pierde la detección brevemente antes de confirmarla, se conserva la candidata.
const GRACIA_DETECCION_MS = 400;
const AVISO_SIN_HOJA_MS = 6000;
const REPETIR_AVISO_MS = 8000;
const CONFIRMAR_GUIA_MS = 800; // evita reaccionar a una clasificación aislada
const CONFIRMAR_CAMBIO_GUIA_MS = 1500; // exige más estabilidad para cambiar de instrucción
const REPETIR_GUIA_MS = 6000;
const VELOCIDAD_VOZ = 1.8;

// Para la guía lateral: debe verse una franja alta y suficientemente ancha
// pegada a UN solo costado. Una línea horizontal o un pequeño bloque de texto no alcanza.
const LADO_ALTO_MIN = 0.4 * H;
const LADO_ANCHO_MIN = 0.06 * W;
const LADO_RATIO_MIN = 1.2; // alto/ancho: exige una forma predominantemente vertical
const LADO_ANCHO_MAX = 0.75 * W; // si ocupa casi todo el ancho, no se adivina una dirección lateral
const TEXTO_IZQ = 'Mové el celular de a poco hacia la derecha'; // hoja asomando por la izquierda del buffer
const TEXTO_DER = 'Mové el celular de a poco hacia la izquierda'; // hoja asomando por la derecha del buffer

function cuadrilateroValido(pts: { x: number; y: number }[]): boolean {
  'worklet';
  if (pts.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    const p = pts[i];
    if (p.x < MARGEN || p.x > W - MARGEN || p.y < MARGEN || p.y > H - MARGEN) return false;
  }
  let signo = 0;
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    const c = pts[(i + 2) % 4];
    const cruz = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cruz === 0) return false;
    const s = cruz > 0 ? 1 : -1;
    if (signo === 0) signo = s;
    else if (s !== signo) return false;
  }
  return true;
}

// Comprueba si el rectángulo mínimo de un contorno tiene proporciones y relleno
// compatibles con una hoja. Se usa SOLO para las instrucciones de distancia;
// no endurece los criterios de captura de una hoja ya reconocida.
function geometriaCompatibleConHoja(area: number, ancho: number, alto: number): boolean {
  'worklet';
  if (ancho <= 0 || alto <= 0) return false;
  const corto = Math.min(ancho, alto);
  const largo = Math.max(ancho, alto);
  const proporcion = largo / corto;
  const relleno = area / (ancho * alto);
  return proporcion >= RATIO_HOJA_MIN && proporcion <= RATIO_HOJA_MAX &&
    relleno >= RELLENO_HOJA_MIN;
}

// Un contorno solo justifica "Alejate" si ya parece una hoja A4 y toca
// LOS CUATRO bordes. Dos lados opuestos, tres lados o el tamaño de la caja por sí
// solos no alcanzan: así una línea horizontal no puede provocar una falsa cercanía.
function estaCerca(r: { x: number; y: number; width: number; height: number }): boolean {
  'worklet';
  const arriba = r.y <= MARGEN;
  const abajo = r.y + r.height >= H - MARGEN;
  const izquierda = r.x <= MARGEN;
  const derecha = r.x + r.width >= W - MARGEN;
  return arriba && abajo && izquierda && derecha;
}

// Un fragmento lateral solo se considera hoja si forma una franja alta, no muy ancha,
// y toca exactamente uno de los dos costados. Esto evita activar la guía con renglones
// de texto horizontales o con contornos que atraviesan ambos lados.
function candidatoLateralValido(r: { x: number; y: number; width: number; height: number }): boolean {
  'worklet';
  const tocaIzquierda = r.x <= MARGEN;
  const tocaDerecha = r.x + r.width >= W - MARGEN;
  const tocaUnSoloCostado = tocaIzquierda !== tocaDerecha;
  const altoAncho = r.height / Math.max(r.width, 1);
  return tocaUnSoloCostado &&
    r.height >= LADO_ALTO_MIN &&
    r.width >= LADO_ANCHO_MIN &&
    r.width <= LADO_ANCHO_MAX &&
    altoAncho >= LADO_RATIO_MIN;
}

// Desviación del lado largo de un rectángulo respecto de la vertical del buffer.
// Se utiliza únicamente para validar el respaldo de hoja parcialmente recortada.
function desviacionVertical(angulo: number, w: number, h: number): number {
  'worklet';
  const eje = w >= h ? angulo : angulo + 90;
  let d = (eje - 90) % 180;
  if (d > 90) d -= 180;
  if (d <= -90) d += 180;
  return d;
}

function decir(texto: string, onFin?: () => void) {
  Speech.stop();
  Speech.speak(texto, {
    rate: VELOCIDAD_VOZ,
    onDone: onFin,
    onStopped: onFin,
    onError: onFin,
  });
}

type Props = {
  onCapture: (uri: string) => void;
  /** TalkBack / VoiceOver activo: cada activación del lector llega como un solo toque. */
  lectorActivo?: boolean;
};

export default function DeteccionPrueba({ onCapture, lectorActivo = false }: Props) {
  const device = useCameraDevice('back');
  const { hasPermission, requestPermission } = useCameraPermission();
  // Foto de 1440×1920 en vez de la predeterminada de 12 MP: alcanza de sobra para
  // leer el texto y se sube al servidor mucho más rápido con datos móviles.
  const photoOutput = usePhotoOutput({
    targetResolution: CommonResolutions.FHD_4_3,
    quality: 0.7,
  });
  const { resizer } = useResizer({
    width: W, height: H,
    channelOrder: 'bgr', dataType: 'uint8',
    pixelLayout: 'interleaved', scaleMode: 'contain',
  });

  const [activa, setActiva] = useState(true);
  const [estado, setEstado] = useState('Buscando hoja…');
  const [dbg, setDbg] = useState('');
  const onDbg = useCallback((t: string) => setDbg(t), []);

  const desde = useRef(0);
  const hojaConfirmada = useRef(false);
  const ultimaVista = useRef(0);
  const ocupado = useRef(false);
  const ultimoAvisoSinHoja = useRef(0);
  // Los estados 2–5 comparten un único controlador: distancia y desplazamiento lateral.
  const guiaCandidata = useRef(0);
  const desdeGuiaCandidata = useRef(0);
  const ultimaGuiaConfirmada = useRef(0);
  const ultimoAvisoGuia = useRef(0);
  // Momento en que terminó de hablarse el último aviso de guía (Infinity mientras habla).
  const finAvisoGuia = useRef(0);
  const avisoGuiaId = useRef(0);
  const capturaTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Un aviso importante (oferta de linterna, linterna prendida/apagada) no debe
  // quedar cortado por la guía, que habla seguido: mientras suena, la guía espera.
  const avisoPrioritarioHasta = useRef(0);

  // Inclinación actual del celular, medida con el acelerómetro.
  const inclinado = useRef(false);

  // Vibración de cercanía.
  const ultimaCerca = useRef(0);
  const desdeCerca = useRef(0);
  const cercaniaActual = useRef(0);

  // Linterna.
  const [linterna, setLinterna] = useState(linternaPreferida);
  const linternaRef = useRef(linternaPreferida);
  const ultimoToque = useRef(0);
  const tieneLinterna = device?.hasTorch ?? false;

  useEffect(() => { requestPermission(); }, [requestPermission]);

  // Si por algún motivo falta el permiso al llegar acá, decirlo en voz alta.
  useEffect(() => {
    if (!hasPermission) speakText('No tengo permiso para usar la cámara.');
  }, [hasPermission]);

  const hablarPrioritario = useCallback((texto: string) => {
    // Tope de seguridad por si el motor de voz no avisa que terminó.
    avisoPrioritarioHasta.current = Date.now() + 6000;
    decir(texto, () => { avisoPrioritarioHasta.current = 0; });
  }, []);

  // Inclinación: ángulo entre el celular y la horizontal. Con el celular
  // acostado y la cámara hacia la mesa, la gravedad cae casi toda sobre el eje z.
  useEffect(() => {
    let suscripcion: { remove: () => void } | null = null;
    try {
      Accelerometer.setUpdateInterval(200);
      suscripcion = Accelerometer.addListener(({ x, y, z }) => {
        const angulo = (Math.atan2(Math.sqrt(x * x + y * y), Math.abs(z)) * 180) / Math.PI;
        if (inclinado.current) {
          if (angulo < INCLINACION_OK) inclinado.current = false;
        } else if (angulo > INCLINACION_MAX) {
          inclinado.current = true;
        }
      });
    } catch {
      // Sin acelerómetro: simplemente no hay guía de inclinación.
    }
    return () => suscripcion?.remove();
  }, []);

  // Vibración de cercanía: pulsos cada vez más espaciados a medida que se aleja.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const ahora = Date.now();
      const activa =
        !ocupado.current &&
        !hojaConfirmada.current &&
        ahora - ultimaCerca.current < GRACIA_DETECCION_MS &&
        ultimaCerca.current - desdeCerca.current >= VIBRAR_DESDE_MS;

      if (activa) {
        vibratePulse(VIBRACION_PULSO_MS);
        const intervalo =
          VIBRACION_INTERVALO_LENTO -
          (VIBRACION_INTERVALO_LENTO - VIBRACION_INTERVALO_RAPIDO) * cercaniaActual.current;
        timer = setTimeout(tick, intervalo);
      } else {
        timer = setTimeout(tick, 100);
      }
    };
    timer = setTimeout(tick, 100);
    return () => clearTimeout(timer);
  }, []);

  // Linterna: con poca luz sostenida se OFRECE una sola vez por sesión.
  // Nunca se prende sin que la usuaria lo pida. El sensor de luz existe en Android.
  useEffect(() => {
    if (Platform.OS !== 'android' || !tieneLinterna) return;

    let cancelado = false;
    let suscripcion: { remove: () => void } | null = null;
    let desdeOscuro = 0;

    LightSensor.isAvailableAsync()
      .then((disponible) => {
        if (!disponible || cancelado) return;
        LightSensor.setUpdateInterval(500);
        suscripcion = LightSensor.addListener(({ illuminance }) => {
          if (linternaOfrecida || linternaRef.current || ocupado.current) return;

          if (illuminance >= LUZ_BAJA_LUX) {
            desdeOscuro = 0;
            return;
          }
          const ahora = Date.now();
          if (desdeOscuro === 0) desdeOscuro = ahora;
          if (ahora - desdeOscuro >= LUZ_BAJA_SOSTENIDA_MS) {
            linternaOfrecida = true;
            hablarPrioritario(TEXTO_OFRECER_LINTERNA);
          }
        });
      })
      .catch(() => {});

    return () => {
      cancelado = true;
      suscripcion?.remove();
    };
  }, [tieneLinterna, hablarPrioritario]);

  const alternarLinterna = useCallback(() => {
    if (!tieneLinterna) {
      hablarPrioritario('Este celular no tiene linterna.');
      return;
    }
    const nueva = !linternaRef.current;
    linternaRef.current = nueva;
    linternaPreferida = nueva;
    linternaOfrecida = true; // si ya la manejó, no ofrecerla más
    setLinterna(nueva);
    vibratePulse(80);
    hablarPrioritario(nueva ? 'Linterna prendida' : 'Linterna apagada');
  }, [tieneLinterna, hablarPrioritario]);

  // Doble toque en la pantalla: prende o apaga la linterna. Con lector de
  // pantalla, su propio doble toque ya llega como una única activación.
  const onToquePantalla = useCallback(() => {
    if (lectorActivo) {
      alternarLinterna();
      return;
    }
    const ahora = Date.now();
    if (ahora - ultimoToque.current < DOBLE_TOQUE_MS) {
      ultimoToque.current = 0;
      alternarLinterna();
    } else {
      ultimoToque.current = ahora;
    }
  }, [lectorActivo, alternarLinterna]);

  useEffect(() => () => {
    if (capturaTimer.current !== null) clearTimeout(capturaTimer.current);
  }, []);

  // Cuando no hay una geometría fiable, no inventa si hay que acercar o alejar.
  // Da una búsqueda física concreta: barrer hacia la derecha y luego volver hacia la izquierda.
  useEffect(() => {
    ultimaVista.current = Date.now();
    const t = setInterval(() => {
      const ahora = Date.now();
      if (
        !ocupado.current &&
        guiaCandidata.current === 0 &&
        ahora >= avisoPrioritarioHasta.current &&
        ahora - ultimaVista.current > AVISO_SIN_HOJA_MS &&
        ahora - ultimoAvisoSinHoja.current > REPETIR_AVISO_MS
      ) {
        ultimoAvisoSinHoja.current = ahora;
        decir('No encuentro la hoja. Mové el celular despacio hacia tu derecha, apuntando a la mesa. Después volvé hacia tu izquierda.');
      }
    }, 1000);
    return () => clearInterval(t);
  }, []);

  const capturar = useCallback(async () => {
    try {
      if (capturaTimer.current !== null) {
        clearTimeout(capturaTimer.current);
        capturaTimer.current = null;
      }
      setEstado('Capturando…');
      vibratePulse([0, 100, 50, 100]);
      const photo = await photoOutput.capturePhoto({}, {});
      const path = await photo.saveToTemporaryFileAsync();
      photo.dispose();
      setActiva(false);
      onCapture(path.startsWith('file://') ? path : `file://${path}`);
    } catch {
      ocupado.current = false;
      if (capturaTimer.current !== null) {
        clearTimeout(capturaTimer.current);
        capturaTimer.current = null;
      }
      desde.current = 0;
      hojaConfirmada.current = false;
      ultimaVista.current = Date.now();
      setEstado('Buscando hoja…');
      speakText('No se pudo tomar la foto. Intentá de nuevo');
    }
  }, [photoOutput, onCapture]);

  // Se conserva la captura sencilla: cualquier hoja reconocida puede capturarse
  // sin exigir centrado ni orientación. Si no hay una geometría lista, se mantienen
  // las indicaciones de distancia y laterales, filtradas para evitar cambios fugaces.
  const onInfo = useCallback((est: number, c: number[] | null, cercania: number) => {
    if (ocupado.current) return;
    const ahora = Date.now();

    // Seguimiento de cercanía para la vibración (independiente de la voz).
    if (est === 2) {
      if (ahora - ultimaCerca.current >= GRACIA_DETECCION_MS) desdeCerca.current = ahora;
      ultimaCerca.current = ahora;
      cercaniaActual.current = cercania;
    }

    if (est === 1 && c) {
      const tiempoSinDeteccion = ahora - ultimaVista.current;
      const nuevaCandidata = desde.current === 0 || tiempoSinDeteccion >= GRACIA_DETECCION_MS;
      ultimaVista.current = ahora;
      guiaCandidata.current = 0;
      desdeGuiaCandidata.current = 0;
      ultimaGuiaConfirmada.current = 0;
      ultimoAvisoGuia.current = 0;

      if (nuevaCandidata) {
        desde.current = ahora;
        hojaConfirmada.current = false;
        setEstado('Detectando hoja…');
        return;
      }

      // Una segunda detección válida dentro de la ventana de 400 ms confirma la hoja.
      // Desde este momento, los cambios de estado posteriores no cancelan la foto.
      if (!hojaConfirmada.current) {
        hojaConfirmada.current = true;
        setEstado('Hoja detectada. Tomando foto…');
        decir('Hoja detectada. Tomando la foto.');

        if (capturaTimer.current !== null) clearTimeout(capturaTimer.current);
        capturaTimer.current = setTimeout(() => {
          capturaTimer.current = null;
          if (ocupado.current || !hojaConfirmada.current) return;
          ocupado.current = true;
          void capturar();
        }, CAPTURA_RAPIDA_MS);
      }
      return;
    }

    // Una vez confirmada la hoja, no se vuelve a evaluar el encuadre: la captura
    // ya está programada y debe ejecutarse aunque el detector fluctúe mientras tanto.
    if (hojaConfirmada.current) return;

    // Antes de confirmar, tolerar una pérdida breve de detección.
    if (desde.current !== 0 && ahora - ultimaVista.current < GRACIA_DETECCION_MS) return;

    if (capturaTimer.current !== null) {
      clearTimeout(capturaTimer.current);
      capturaTimer.current = null;
    }
    desde.current = 0;
    hojaConfirmada.current = false;

    // Si el celular está inclinado, eso se corrige primero: con el celular
    // torcido la hoja se ve deformada y las demás indicaciones no son fiables.
    const guia = inclinado.current ? EST_INCLINADO : est;

    if (guia >= 2 && guia <= EST_ATRAS) {
      ultimaVista.current = ahora;
      const mensaje = guia === 2 ? TEXTO_ALEJAR
        : guia === 3 ? TEXTO_ACERCAR
        : guia === 4 ? TEXTO_IZQ
        : guia === 5 ? TEXTO_DER
        : guia === EST_INCLINADO ? TEXTO_INCLINADO
        : guia === EST_ADELANTE ? TEXTO_ADELANTE
        : TEXTO_ATRAS;

      if (guiaCandidata.current !== guia) {
        guiaCandidata.current = guia;
        desdeGuiaCandidata.current = ahora;
      }

      // La primera instrucción requiere 800 ms. Cualquier cambio respecto de la
      // última instrucción confirmada requiere 1,5 s, también entre distancia y lateral.
      const cambioDeGuia =
        ultimaGuiaConfirmada.current !== 0 && ultimaGuiaConfirmada.current !== guia;
      const espera = cambioDeGuia ? CONFIRMAR_CAMBIO_GUIA_MS : CONFIRMAR_GUIA_MS;
      if (ahora - desdeGuiaCandidata.current < espera) return;

      setEstado(mensaje);

      // Mientras suena un aviso prioritario (linterna), la guía espera su turno.
      if (ahora < avisoPrioritarioHasta.current) return;

      // Registra cuándo termina de hablarse el aviso, para medir la pausa
      // de 1 s desde el final de la frase y no desde su comienzo.
      const decirGuia = (texto: string) => {
        const id = ++avisoGuiaId.current;
        ultimoAvisoGuia.current = ahora;
        finAvisoGuia.current = Number.POSITIVE_INFINITY;
        decir(texto, () => {
          if (id === avisoGuiaId.current) finAvisoGuia.current = Date.now();
        });
      };

      const esDistancia = guia === 2 || guia === 3;
      if (ultimaGuiaConfirmada.current !== guia) {
        ultimaGuiaConfirmada.current = guia;
        decirGuia(mensaje);
      } else if (
        esDistancia &&
        ahora - finAvisoGuia.current >= PAUSA_DISTANCIA_MS
      ) {
        // Sigue demasiado cerca o lejos un segundo después del aviso: insistir.
        decirGuia(guia === 2 ? TEXTO_ALEJAR_MAS : TEXTO_ACERCAR_MAS);
      } else if (ahora - ultimoAvisoGuia.current >= REPETIR_GUIA_MS) {
        // Otras guías, o respaldo si el motor de voz no avisó el final de la frase.
        decirGuia(mensaje);
      }
      return;
    }

    // No hay una geometría ni una señal fiable para guiar. Un hueco breve entre
    // detecciones no borra inmediatamente la candidata de guía.
    if (
      guiaCandidata.current !== 0 &&
      ahora - ultimaVista.current < GRACIA_DETECCION_MS
    ) return;
    guiaCandidata.current = 0;
    desdeGuiaCandidata.current = 0;
    setEstado('Buscando hoja…');
  }, [capturar]);

  if (!hasPermission) {
    return (
      <Pressable
        style={[StyleSheet.absoluteFill, styles.sinCamara]}
        onPress={() => requestPermission()}
        accessibilityRole="button"
        accessibilityLabel="Sin permiso de cámara. Tocá dos veces para pedirlo"
      >
        <Text style={styles.bannerText}>Sin permiso de cámara</Text>
      </Pressable>
    );
  }
  if (device == null) {
    return (
      <View style={[StyleSheet.absoluteFill, styles.sinCamara]} accessible accessibilityLabel="No se encontró la cámara">
        <Text style={styles.bannerText}>Sin cámara</Text>
      </View>
    );
  }

  return (
    <View style={StyleSheet.absoluteFill}>
      <SkiaCamera
        style={StyleSheet.absoluteFill}
        device={device}
        isActive={activa}
        torchMode={linterna && tieneLinterna ? 'on' : 'off'}
        outputs={[photoOutput]}
        targetResolution={{ width: 1280, height: 960 }}
        orientationSource="interface"
        onFrame={(frame, render) => {
          'worklet';
          const resized = resizer!.resize(frame) as GPUFrame;
          const pixels = new Uint8Array(resized.getPixelBuffer());
          const src = Mat.createFromBuffer('uint8', H, W, 3, pixels);
          const gray = Mat.create(0, 0, DataTypes.CV_8U);
          const edges = Mat.create(0, 0, DataTypes.CV_8U);
          const kernel = OpenCV.getStructuringElement(MorphShapes.MORPH_RECT, Size.create(5, 5));
          const contours = MatVector.create();

          OpenCV.cvtColor(src, gray, ColorConversionCodes.COLOR_BGR2GRAY);
          OpenCV.GaussianBlur(gray, gray, Size.create(5, 5), 0);
          OpenCV.Canny(gray, edges, 12, 36);
          OpenCV.morphologyEx(edges, edges, MorphTypes.MORPH_CLOSE, kernel);
          OpenCV.findContours(
            edges, contours,
            RetrievalModes.RETR_LIST, ContourApproximationModes.CHAIN_APPROX_SIMPLE
          );

          // Primera pasada: busca un contorno grande que pueda aproximarse a cuatro puntos.
          // El diagnóstico separa el último candidato examinado de la geometría que realmente
          // consiguió habilitar la captura; antes dbgQ podía quedar sobrescrito por otro contorno.
          let principalInfo = 'ningun candidato >=20%';
          let principalArea = 0;
          let listoInfo = 'no encontrado';
          let listoOrigen = '';
          let corners: number[] | null = null;
          let mejorArea = 0;
          const areas: number[] = [];
          for (let i = 0; i < contours.length; i++) {
            const contour = contours.get(i);
            const area = OpenCV.contourArea(contour, false).value;
            areas.push(area);
            if (area < MIN_AREA || area > MAX_AREA || area <= mejorArea) continue;
            const peri = OpenCV.arcLength(contour, true).value;
            const approx = PointVector.create();
            OpenCV.approxPolyDP(contour, approx, 0.02 * peri, true);
            const pts = approx.length === 4 ? approx.getAll() : null;
            const quadValido = pts !== null && cuadrilateroValido(pts);
            if (area > principalArea) {
              principalArea = area;
              principalInfo = `i${i} n${approx.length} a${((area / (W * H)) * 100) | 0}% quad${quadValido ? 'valido' : 'no'}`;
            }
            if (quadValido && pts) {
              corners = [pts[0].x, pts[0].y, pts[1].x, pts[1].y, pts[2].x, pts[2].y, pts[3].x, pts[3].y];
              mejorArea = area;
              listoInfo = `i${i} n4 a${((area / (W * H)) * 100) | 0}%`;
              listoOrigen = 'quad4';
            }
            approx.release();
          }

          // Respaldo: rectángulo mínimo del contorno EXTERIOR. Permite que el detector
          // reconstruya las cuatro esquinas aunque la aproximación del contorno tenga 5+ vértices.
          // Se conserva la colección externa hasta terminar la clasificación lateral, porque
          // sus contornos representan mejor el borde de la hoja y excluyen texto interior.
          let contornosExternos: MatVector | null = null;
          if (!corners) {
            contornosExternos = MatVector.create();
            OpenCV.findContours(
              edges, contornosExternos,
              RetrievalModes.RETR_EXTERNAL, ContourApproximationModes.CHAIN_APPROX_SIMPLE
            );
            let mejorR = 0;
            for (let i = 0; i < contornosExternos.length; i++) {
              const cnt = contornosExternos.get(i);
              const area = OpenCV.contourArea(cnt, false).value;
              if (area < MIN_AREA || area > MAX_AREA || area <= mejorR) continue;

              const rr = OpenCV.minAreaRect(cnt);
              const largo = Math.max(rr.width, rr.height);
              const corto = Math.min(rr.width, rr.height);

              if (corto > 0 && area / (largo * corto) >= 0.8) {
                const ang = (rr.angle * Math.PI) / 180;
                const co = Math.cos(ang);
                const si = Math.sin(ang);
                const hw = rr.width / 2;
                const hh = rr.height / 2;
                const dx = [-hw, hw, hw, -hw];
                const dy = [-hh, -hh, hh, hh];
                const pts: { x: number; y: number }[] = [];
                for (let k = 0; k < 4; k++) {
                  pts.push({
                    x: rr.x + dx[k] * co - dy[k] * si,
                    y: rr.y + dx[k] * si + dy[k] * co,
                  });
                }
                if (cuadrilateroValido(pts)) {
                  corners = [
                    pts[0].x, pts[0].y, pts[1].x, pts[1].y,
                    pts[2].x, pts[2].y, pts[3].x, pts[3].y,
                  ];
                  mejorR = area;
                  listoInfo = `ext${i} a${((area / (W * H)) * 100) | 0}%`;
                  listoOrigen = 'minAreaRect';
                }
              }
              rr.release();
            }

            // Respaldo para un recorte pequeño de la hoja contra el borde del cuadro.
            // No exige cuatro esquinas visibles: estima el rectángulo a partir del contorno restante.
            if (!corners) {
              let mejorC = 0;
              for (let i = 0; i < contornosExternos.length; i++) {
                const cnt = contornosExternos.get(i);
                const rr = OpenCV.minAreaRect(cnt);
                const largo = Math.max(rr.width, rr.height);
                const corto = Math.min(rr.width, rr.height);

                if (corto > 0) {
                  const ra = largo * corto;
                  const ratio = largo / corto;

                  if (ratio >= RATIO_HOJA_MIN && ratio <= RATIO_HOJA_MAX && ra >= MIN_AREA && ra <= W * H) {
                    const lleno = OpenCV.contourArea(cnt, false).value / ra;
                    let forma = lleno >= 0.8;
                    if (!forma && lleno < 0.5) {
                      const peri = OpenCV.arcLength(cnt, true).value;
                      forma = peri / (4 * (rr.width + rr.height)) >= 0.6;
                    }

                    if (forma && Math.abs(desviacionVertical(rr.angle, rr.width, rr.height)) <= 12) {
                      const bb = OpenCV.boundingRect(cnt);
                      const izq = bb.x <= MARGEN;
                      const der = bb.x + bb.width >= W - MARGEN;
                      const arr = bb.y <= MARGEN;
                      const abj = bb.y + bb.height >= H - MARGEN;

                      if (!((izq && der) || (arr && abj))) {
                        let faltan = 0;
                        if (arr || abj) faltan = Math.max(faltan, 1 - largo / (1.414 * corto));
                        if (izq || der) faltan = Math.max(faltan, 1 - (corto * 1.414) / largo);

                        if (faltan <= CLIP_MAX && ra > mejorC) {
                          const ang = (rr.angle * Math.PI) / 180;
                          const co = Math.cos(ang);
                          const si = Math.sin(ang);
                          const hw = rr.width / 2;
                          const hh = rr.height / 2;
                          const dx = [-hw, hw, hw, -hw];
                          const dy = [-hh, -hh, hh, hh];
                          const q: number[] = [];
                          for (let k = 0; k < 4; k++) {
                            q.push(rr.x + dx[k] * co - dy[k] * si);
                            q.push(rr.y + dx[k] * si + dy[k] * co);
                          }
                          corners = q;
                          mejorC = ra;
                          listoInfo = `ext${i} a${((ra / (W * H)) * 100) | 0}%`;
                          listoOrigen = 'recorte';
                        }
                      }
                      bb.release();
                    }
                  }
                }
                rr.release();
              }
            }
          }

          // Si no se reconoce una hoja lista, conservar las ayudas de distancia,
          // pero SOLO a partir de contornos geométricamente compatibles con una hoja.
          // Así una línea de texto que toca izquierda y derecha no provoca "Alejate",
          // y un rectángulo horizontal pequeño tampoco provoca "Acercate".
          let est = corners ? 1 : 0;
          let cercaInfo = 'sin contorno compatible';
          let lejosInfo = 'sin quad pequeño compatible';
          let lateralInfo = 'sin candidato lateral';
          let mejorPequenoInfo = 'ningun contorno entre 5-20%';
          let papelInfo = 'no evaluado';
          let verticalInfo = 'no evaluado';
          // Qué tan cerca está (0 = apenas demasiado cerca, 1 = pegado), para la vibración.
          let fraccionCerca = 0;

          if (!corners) {
            // Análisis por brillo. Otsu separa lo claro (papel) de lo oscuro (mesa)
            // y el cierre morfológico rellena las letras, que de otro modo
            // agujerearían la zona del papel.
            let papelCerca = false;
            let papelLejos = false;
            let papelVertical = 0;
            {
              const papel = Mat.create(0, 0, DataTypes.CV_8U);
              const kernelPapel = OpenCV.getStructuringElement(
                MorphShapes.MORPH_RECT, Size.create(KERNEL_PAPEL, KERNEL_PAPEL)
              );
              const contornosPapel = MatVector.create();

              OpenCV.threshold(
                gray, papel, 0, 255,
                ThresholdTypes.THRESH_BINARY | ThresholdTypes.THRESH_OTSU
              );
              OpenCV.morphologyEx(papel, papel, MorphTypes.MORPH_CLOSE, kernelPapel);
              const fraccionClara = OpenCV.countNonZero(papel).value / (W * H);
              OpenCV.findContours(
                papel, contornosPapel,
                RetrievalModes.RETR_EXTERNAL, ContourApproximationModes.CHAIN_APPROX_SIMPLE
              );

              let mayorArea = 0;
              let mayorBordes = 0;
              let mayorArriba = false;
              let mayorAbajo = false;
              let mayorIzq = false;
              let mayorDer = false;
              let mayorAncho = 0;
              let mejorLejosArea = 0;
              for (let i = 0; i < contornosPapel.length; i++) {
                const cnt = contornosPapel.get(i);
                const area = OpenCV.contourArea(cnt, false).value;
                if (area < PAPEL_LEJOS_MIN * W * H) continue;

                const r = OpenCV.boundingRect(cnt);
                const tocaArriba = r.y <= MARGEN;
                const tocaAbajo = r.y + r.height >= H - MARGEN;
                const tocaIzq = r.x <= MARGEN;
                const tocaDer = r.x + r.width >= W - MARGEN;
                const bordes =
                  (tocaArriba ? 1 : 0) + (tocaAbajo ? 1 : 0) +
                  (tocaIzq ? 1 : 0) + (tocaDer ? 1 : 0);

                if (area > mayorArea) {
                  mayorArea = area;
                  mayorBordes = bordes;
                  mayorArriba = tocaArriba;
                  mayorAbajo = tocaAbajo;
                  mayorIzq = tocaIzq;
                  mayorDer = tocaDer;
                  mayorAncho = r.width;
                }

                // Hoja lejana: mancha clara completa (no toca bordes), más chica que
                // una hoja lista y con proporción y relleno de hoja.
                if (bordes === 0 && area < MIN_AREA && area > mejorLejosArea) {
                  const rr = OpenCV.minAreaRect(cnt);
                  const relleno = rr.width > 0 && rr.height > 0
                    ? area / (rr.width * rr.height)
                    : 0;
                  const corto = Math.min(rr.width, rr.height);
                  const proporcion = corto > 0 ? Math.max(rr.width, rr.height) / corto : 0;
                  // Rango de proporción más amplio que el A4 exacto: de lejos y con el
                  // celular inclinado, la perspectiva achata o estira la hoja.
                  if (
                    relleno >= PAPEL_RELLENO_MIN &&
                    proporcion >= PAPEL_RATIO_MIN &&
                    proporcion <= PAPEL_RATIO_MAX
                  ) {
                    papelLejos = true;
                    mejorLejosArea = area;
                  }
                  rr.release();
                }
                r.release();
              }

              // Muy cerca: casi todo el cuadro es papel y la zona clara se sale
              // por al menos tres bordes (el borde de la hoja ya no se ve).
              // No se exige que casi todo el cuadro sea claro: de muy cerca el propio
              // celular hace sombra sobre la hoja y parte del papel queda oscuro.
              papelCerca =
                (mayorBordes === 4 && mayorArea >= PAPEL_CERCA_CUATRO * W * H) ||
                (mayorBordes >= 3 && mayorArea >= PAPEL_CERCA_TRES * W * H);
              if (papelCerca) fraccionCerca = mayorArea / (W * H);

              // Hoja que se sale SOLO por arriba o SOLO por abajo: indicar mover el
              // celular hacia adelante o hacia atrás. Se exige una zona clara grande
              // y ancha para no confundirla con un renglón de texto, y que no cruce
              // de un costado al otro (eso ya lo resuelve la guía de distancia).
              if (
                !papelCerca &&
                mayorArriba !== mayorAbajo &&
                !(mayorIzq && mayorDer) &&
                mayorArea >= VERTICAL_AREA_MIN * W * H &&
                mayorAncho >= VERTICAL_ANCHO_MIN
              ) {
                const sobraLejos = INVERTIR_VERTICAL ? mayorAbajo : mayorArriba;
                papelVertical = sobraLejos ? EST_ADELANTE : EST_ATRAS;
              }
              verticalInfo = `arriba${mayorArriba ? 'si' : 'no'} abajo${mayorAbajo ? 'si' : 'no'} ancho${mayorAncho} -> ${papelVertical === EST_ADELANTE ? 'ADELANTE' : papelVertical === EST_ATRAS ? 'ATRAS' : 'nada'}`;

              papelInfo =`claro${Math.round(fraccionClara * 100)}% mayor${Math.round((mayorArea / (W * H)) * 100)}% bordes${mayorBordes} lejos${papelLejos ? `si a${Math.round((mejorLejosArea / (W * H)) * 100)}%` : 'no'} -> ${papelCerca ? 'ALEJAR' : papelLejos ? 'ACERCAR' : 'nada'}`;

              contornosPapel.release();
              kernelPapel.release();
              papel.release();
            }

            let cerca = false;
            let mejorDiagnosticoCercaArea = 0;
            let diagnosticoCerca = 'ningun contorno >=5%';
            let mejorCercaArea = 0;
            let diagnosticoCercaConfirmada = '';

            // No se toma simplemente el contorno de mayor área: se revisan todos y
            // se considera cercano únicamente si parece una hoja A4 y, además,
            // toca simultáneamente los cuatro bordes del cuadro.
            for (let i = 0; i < areas.length; i++) {
              const area = areas[i];
              if (area < MIN_LEJOS) continue;

              const contour = contours.get(i);
              const rr = OpenCV.minAreaRect(contour);
              const geometriaValida = geometriaCompatibleConHoja(area, rr.width, rr.height);
              const corto = Math.min(rr.width, rr.height);
              const largo = Math.max(rr.width, rr.height);
              const proporcion = corto > 0 ? largo / corto : 0;
              const relleno = rr.width > 0 && rr.height > 0
                ? area / (rr.width * rr.height)
                : 0;

              const r = OpenCV.boundingRect(contour);
              const arriba = r.y <= MARGEN;
              const abajo = r.y + r.height >= H - MARGEN;
              const izquierda = r.x <= MARGEN;
              const derecha = r.x + r.width >= W - MARGEN;
              const bordes = `${arriba ? 'T' : ''}${abajo ? 'B' : ''}${izquierda ? 'L' : ''}${derecha ? 'R' : ''}` || '-';
              const ocupa = (r.width * r.height) / (W * H);
              const activaAlejar = geometriaValida && estaCerca(r);
              const detalle = `i${i} a${((area / (W * H)) * 100) | 0}% bb${r.x},${r.y},${r.width},${r.height} bordes${bordes} ratio${Math.round(proporcion * 100) / 100} rell${Math.round(relleno * 100)}% ocupa${Math.round(ocupa * 100)}% forma${geometriaValida ? 'si' : 'no'}`;

              if (area > mejorDiagnosticoCercaArea) {
                mejorDiagnosticoCercaArea = area;
                diagnosticoCerca = `${detalle} -> ${activaAlejar ? 'ALEJAR' : 'no'}`;
              }
              if (activaAlejar && area > mejorCercaArea) {
                cerca = true;
                mejorCercaArea = area;
                diagnosticoCercaConfirmada = `${detalle} -> SI`;
              }

              r.release();
              rr.release();
            }

            cercaInfo = cerca ? diagnosticoCercaConfirmada : diagnosticoCerca;
            if (cerca) {
              fraccionCerca = Math.max(fraccionCerca, mejorCercaArea / (W * H));
            }

            if (cerca || papelCerca) {
              est = 2;
            } else if (papelLejos) {
              // Una hoja chica y completa en el centro es una señal más clara que
              // cualquier franja lateral: se evalúa antes para que no la tape.
              est = 3;
              lateralInfo = 'no evaluado: ACERCAR por brillo';
            } else {
              // Antes de decir "Acercate", buscar una hoja que asome por UN solo costado.
              // Se exige una franja alta y predominantemente vertical para no confundirla
              // con renglones de texto. El lado del buffer está invertido respecto al movimiento.
              let lateralIzqArea = 0;
              let lateralDerArea = 0;
              let lateralIzqDetalle = '';
              let lateralDerDetalle = '';

              const fuenteLateral = contornosExternos ?? contours;
              for (let i = 0; i < fuenteLateral.length; i++) {
                const contour = fuenteLateral.get(i);
                const r = OpenCV.boundingRect(contour);
                if (candidatoLateralValido(r)) {
                  const cajaArea = r.width * r.height;
                  const detalle = `i${i} caja${r.width}x${r.height} x${r.x} y${r.y} alto/ancho${(Math.round((r.height / Math.max(r.width, 1)) * 100) / 100)}`;
                  if (r.x <= MARGEN && cajaArea > lateralIzqArea) {
                    lateralIzqArea = cajaArea;
                    lateralIzqDetalle = detalle;
                  } else if (r.x + r.width >= W - MARGEN && cajaArea > lateralDerArea) {
                    lateralDerArea = cajaArea;
                    lateralDerDetalle = detalle;
                  }
                }
                r.release();
              }

              if (lateralIzqArea > 0 && lateralDerArea > 0) {
                // Hay señales en ambos costados: no se inventa una dirección.
                lateralInfo = `ambiguo; izq ${lateralIzqDetalle}; der ${lateralDerDetalle}`;
              } else if (lateralIzqArea > 0) {
                est = 4;
                lateralInfo = `EST4 -> mover a la derecha; ${lateralIzqDetalle}`;
              } else if (lateralDerArea > 0) {
                est = 5;
                lateralInfo = `EST5 -> mover a la izquierda; ${lateralDerDetalle}`;
              }

              // Sin indicación lateral: ¿la hoja se sale por arriba o por abajo?
              if (est === 0 && papelVertical !== 0) {
                est = papelVertical;
              }

              // Si lo lateral fue ambiguo (señales en ambos costados) igual se
              // evalúa "Acercate"; antes la ambigüedad bloqueaba esta indicación.
              if (est === 0) {
                // Para "Acercate" se requiere además de un cuadrilátero convexo,
                // proporción A4 y suficiente relleno del rectángulo mínimo.
                let lejos = false;
                let mejorPequenoArea = 0;
                mejorPequenoInfo = 'ningun contorno entre 5-20%';

                for (let i = 0; i < areas.length && !lejos; i++) {
                  const area = areas[i];
                  if (area < MIN_LEJOS || area >= MIN_AREA) continue;

                  const contour = contours.get(i);
                  const peri = OpenCV.arcLength(contour, true).value;
                  const approx = PointVector.create();
                  OpenCV.approxPolyDP(contour, approx, 0.02 * peri, true);
                  const pts = approx.length === 4 ? approx.getAll() : null;
                  const quadValido = pts !== null && cuadrilateroValido(pts);

                  const rr = OpenCV.minAreaRect(contour);
                  const geometriaValida = geometriaCompatibleConHoja(area, rr.width, rr.height);
                  const corto = Math.min(rr.width, rr.height);
                  const largo = Math.max(rr.width, rr.height);
                  const proporcion = corto > 0 ? largo / corto : 0;
                  const relleno = rr.width > 0 && rr.height > 0
                    ? area / (rr.width * rr.height)
                    : 0;
                  const valida = quadValido && geometriaValida;

                  const r = OpenCV.boundingRect(contour);
                  const detalle = `i${i} n${approx.length} a${((area / (W * H)) * 100) | 0}% bb${r.x},${r.y},${r.width},${r.height} ratio${Math.round(proporcion * 100) / 100} rell${Math.round(relleno * 100)}% quad${quadValido ? 'si' : 'no'} forma${geometriaValida ? 'si' : 'no'}`;

                  if (area > mejorPequenoArea) {
                    mejorPequenoArea = area;
                    mejorPequenoInfo = detalle;
                  }
                  if (valida) {
                    lejos = true;
                    lejosInfo = detalle;
                  }

                  r.release();
                  rr.release();
                  approx.release();
                }
                est = lejos ? 3 : 0;
              }
            }
          }

          if (DEBUG_VISUAL && Math.random() < 0.1) {
            const estadoDebug = est === 1 ? 'LISTA' : est === 2 ? 'ALEJAR' : est === 3 ? 'ACERCAR' : est === 4 ? 'LATERAL IZQ' : est === 5 ? 'LATERAL DER' : est === EST_ADELANTE ? 'ADELANTE' : est === EST_ATRAS ? 'ATRAS' : 'SIN CLASIFICAR';
            const listaDebug = corners
              ? `si ${listoOrigen} ${listoInfo}`
              : `no; candidato principal ${principalInfo}`;
            const lejosDebug = est === 3
              ? lejosInfo
              : est === 2
                ? 'no evaluado: ALEJAR confirmado'
                : mejorPequenoInfo;
            scheduleOnRN(
              onDbg,
              `frame ${frame.width}x${frame.height} or=${frame.orientation}\nbuf ${W}x${H}\nest ${est} ${estadoDebug}\nLISTA: ${listaDebug}\nALEJAR: ${cercaInfo}\nLATERAL: ${lateralInfo}\nACERCAR: ${lejosDebug}\nPAPEL: ${papelInfo}\nVERTICAL: ${verticalInfo}`
            );
          }

          // Cercanía normalizada: 0 apenas por encima del umbral de "Alejate", 1 pegado.
          const cercania = est === 2
            ? Math.min(1, Math.max(0, (fraccionCerca - PAPEL_CERCA_CUATRO) / (0.95 - PAPEL_CERCA_CUATRO)))
            : 0;
          scheduleOnRN(onInfo, est, est === 1 ? corners : null, cercania);

          if (contornosExternos) contornosExternos.release();

          render(({ canvas, frameTexture }) => {
            canvas.drawImage(frameTexture, 0, 0);
          });

          src.release();
          gray.release();
          edges.release();
          kernel.release();
          contours.release();
          resized.dispose();
          frame.dispose();
        }}
      />
      {/* Toda la pantalla: doble toque para prender o apagar la linterna. */}
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={onToquePantalla}
        accessibilityRole="button"
        accessibilityLabel={
          linterna
            ? 'Buscando la hoja. Tocá dos veces para apagar la linterna'
            : 'Buscando la hoja. Tocá dos veces para prender la linterna'
        }
      />
      <View style={styles.banner} pointerEvents="none">
        <Text style={styles.bannerText}>{estado}</Text>
      </View>
      {DEBUG_VISUAL && (
        <View style={[styles.banner, { top: 150 }]} pointerEvents="none">
          <Text style={{ color: '#7CFC00', fontSize: 12, lineHeight: 15 }}>{dbg}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    position: 'absolute', top: 60, left: 20, right: 20,
    backgroundColor: 'rgba(0,0,0,0.6)', padding: 12, borderRadius: 12,
  },
  bannerText: { color: '#fff', fontSize: 18, textAlign: 'center' },
  sinCamara: { backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' },
});
