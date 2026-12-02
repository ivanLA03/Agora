import { CameraView, useCameraPermissions } from 'expo-camera';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { LightSensor } from 'expo-sensors';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  BackHandler,
  Image,
  AppState,
  Linking,
  Platform,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

import { CAPTURE_MODE } from '../constants/config';
import { useLectorDePantalla } from '../hooks/useLectorDePantalla';
import { ErrorOCR, pingBackend, uploadImageForOCR } from '../services/ocrService';
import { speakText, stopSpeech, vibratePulse } from '../services/ttsService';
import { fragmentarTexto } from '../utils/fragmentarTexto';
import styles from './AgoraStyles';

type Screen = 'initial' | 'camera' | 'processing' | 'audio' | 'deteccion';

// Mientras el servidor procesa la imagen, se avisa periódicamente que la app
// sigue trabajando, para que el usuario no piense que se colgó.
const AVISO_PROCESANDO_MS = 12000;
const TEXTO_PROCESANDO = 'Procesando imagen';
const TEXTO_ESPERA = 'Esperá un momento, la imagen se está procesando';

// Mantiene la pantalla encendida mientras se busca la hoja, se procesa o se lee:
// si la pantalla se apaga, la app pasa a segundo plano y la voz se corta.
const TAG_PANTALLA_ENCENDIDA = 'agora-pantalla';

// Traduce una falla del procesamiento a un mensaje que diga qué pasó y qué hacer.
function mensajeDeError(error: unknown): string {
  if (error instanceof ErrorOCR) {
    switch (error.codigo) {
      case 'sin-texto':
        return 'No encontré texto en la foto. Probá con más luz, o acercando un poco la hoja.';
      case 'sin-conexion':
        return 'No hay conexión a internet. Revisá la conexión e intentá de nuevo.';
      case 'sin-respuesta':
        return 'El servidor está tardando en responder. Puede estar despertando. Intentá de nuevo en unos segundos.';
      case 'servidor':
        return error.mensajeDelServidor
          ? error.message
          : 'El servidor tuvo un problema al leer la foto. Intentá de nuevo.';
    }
  }
  return 'No se pudo procesar la imagen. Intentá nuevamente.';
}

export default function Agora() {
  const [permission, requestPermission, getPermission] = useCameraPermissions();
  const lectorActivo = useLectorDePantalla();
  const [currentScreen, setCurrentScreen] = useState<Screen>('initial');
  const [photo, setPhoto] = useState<string | null>(null);
  const [extractedText, setExtractedText] = useState<string>('');
  const [isPlaying, setIsPlaying] = useState(false);
  // La lectura llegó al final (para mostrar y anunciar "volver a escuchar").
  const [lecturaTerminada, setLecturaTerminada] = useState(false);

  const operacionRef = useRef<number>(0);
  const cameraRef = useRef<any>(null);

  // Control de la lectura por voz.
  const lecturaIdRef = useRef<number>(0);
  const textoLecturaRef = useRef<string>('');
  const posicionLecturaRef = useRef<number>(0);
  const lecturaFinalizadaRef = useRef<boolean>(false);
  const initialPromptSpokenRef = useRef(false);
  // Estado de Agora (primer plano / segundo plano).
  const appStateRef = useRef(AppState.currentState);
  const [appIsActive, setAppIsActive] = useState(
    AppState.currentState === 'active'
  );

  // Texto pendiente de reproducir.
  const pendingAudioRef = useRef<{
    operation: number;
    text: string;
  } | null>(null);

  // Temporizador de reproducción pendiente.
  const audioTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Errores pendientes.
  const [pendingErrorOperation, setPendingErrorOperation] =
    useState<number | null>(null);

  const errorPresentedRef = useRef<number | null>(null);
  // Última falla del procesamiento, para decir un mensaje específico.
  const errorPendienteRef = useRef<unknown>(null);

  // Último aviso de permiso dicho ('pedir' o 'bloqueado'), para no repetirlo.
  const permisoAvisadoRef = useRef<string | null>(null);
  const getPermissionRef = useRef(getPermission);
  useEffect(() => {
    getPermissionRef.current = getPermission;
  }, [getPermission]);

  const [flashMode, setFlashMode] = useState<'off' | 'on'>('off');
  const [tapCount, setTapCount] = useState<number>(0);
  const [tapTimeout, setTapTimeout] =
    useState<ReturnType<typeof setTimeout> | null>(null);

  // Comprobar conexión con el backend al abrir Agora.
  useEffect(() => {
    pingBackend();
  }, []);

  // Avisos e instrucciones. Con TalkBack o VoiceOver activo se dicen a través del
  // propio lector, para que no se pisen dos voces distintas. La lectura del texto
  // de la hoja siempre usa el motor de voz de la app (permite pausar y reanudar).
  const avisar = useCallback(
    (texto: string) => {
      if (lectorActivo) {
        AccessibilityInfo.announceForAccessibility(texto);
      } else {
        speakText(texto);
      }
    },
    [lectorActivo]
  );

  // Reproducir el aviso inicial cuando la aplicación esté lista.
  useEffect(() => {
    if (
      permission?.granted &&
      currentScreen === 'initial' &&
      !initialPromptSpokenRef.current
    ) {
      initialPromptSpokenRef.current = true;
      avisar(
        lectorActivo
          ? 'Agora lista. Tocá dos veces la pantalla para abrir la cámara'
          : 'Tocá cualquier parte de la pantalla para abrir la cámara'
      );
    }
  }, [permission?.granted, currentScreen, avisar, lectorActivo]);

  // Sin permiso de cámara: explicarlo en voz alta. Si el sistema ya no deja
  // volver a pedirlo, hay que activarlo desde la configuración.
  useEffect(() => {
    if (!permission || permission.granted) return;

    const clave = permission.canAskAgain ? 'pedir' : 'bloqueado';
    if (permisoAvisadoRef.current === clave) return;
    permisoAvisadoRef.current = clave;

    const tocar = lectorActivo ? 'Tocá dos veces la pantalla' : 'Tocá la pantalla';
    avisar(
      permission.canAskAgain
        ? `Agora necesita usar la cámara para leer textos. ${tocar} y después aceptá el permiso que aparece.`
        : `El permiso de cámara está desactivado. ${tocar} para abrir la configuración y activarlo.`
    );
  }, [permission, lectorActivo, avisar]);

  const pedirPermiso = async () => {
    vibratePulse(100);

    if (permission && !permission.canAskAgain) {
      avisar('Abriendo la configuración. Entrá en Permisos, después en Cámara, y elegí Permitir.');
      Linking.openSettings().catch(() => {});
      return;
    }

    const resultado = await requestPermission();
    // Si quedó bloqueado, el efecto de arriba da el aviso correspondiente.
    if (!resultado.granted && resultado.canAskAgain) {
      avisar(
        lectorActivo
          ? 'No se dio el permiso de cámara. Tocá dos veces la pantalla para intentarlo de nuevo.'
          : 'No se dio el permiso de cámara. Tocá la pantalla para intentarlo de nuevo.'
      );
    }
  };

  // Mantener la pantalla encendida mientras la app trabaja o lee.
  useEffect(() => {
    const mantener =
      currentScreen === 'camera' ||
      currentScreen === 'deteccion' ||
      currentScreen === 'processing' ||
      (currentScreen === 'audio' && isPlaying);

    if (!mantener) return;

    activateKeepAwakeAsync(TAG_PANTALLA_ENCENDIDA).catch(() => {});
    return () => {
      deactivateKeepAwake(TAG_PANTALLA_ENCENDIDA).catch(() => {});
    };
  }, [currentScreen, isPlaying]);
  // Detectar cuando Agora pasa a segundo plano o vuelve a estar activa.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      appStateRef.current = nextState;

      const isActive = nextState === 'active';
      setAppIsActive(isActive);

      // Al volver (por ejemplo, desde la configuración del sistema), revisar
      // si se concedió el permiso de cámara.
      if (isActive) getPermissionRef.current().catch(() => {});

      if (!isActive) {
        // Cancelar una reproducción que todavía estaba programada.
        if (audioTimerRef.current !== null) {
          clearTimeout(audioTimerRef.current);
          audioTimerRef.current = null;
        }

        // Invalidar callbacks de la lectura anterior.
        lecturaIdRef.current++;

        // La lectura queda pausada.
        setIsPlaying(false);
      }
    });

    return () => {
      subscription.remove();

      if (audioTimerRef.current !== null) {
        clearTimeout(audioTimerRef.current);
        audioTimerRef.current = null;
      }
    };
  }, []);

  // Botón físico para volver al inicio.
  useEffect(() => {
    const onBackPress = () => {
      if (currentScreen !== 'initial') {
        resetToInitial();
        return true;
      }

      return false;
    };

    const backHandler = BackHandler.addEventListener(
      'hardwareBackPress',
      onBackPress
    );

    return () => backHandler.remove();
  }, [currentScreen]);

  // Sensor de luz.
  useEffect(() => {
    let subscription: any;

    if (currentScreen === 'camera' && Platform.OS === 'android') {
      LightSensor.isAvailableAsync().then((available) => {
        if (available) {
          subscription = LightSensor.addListener(({ illuminance }) => {
            if (illuminance < 100 && flashMode === 'off') {
              setFlashMode('on');
              speakText('Luz baja detectada. Activando flash automáticamente');
              vibratePulse(200);
            } else if (illuminance >= 150 && flashMode === 'on') {
              setFlashMode('off');
              speakText('Buena iluminación detectada');
            }
          });

          LightSensor.setUpdateInterval(1000);
        }
      });
    }

    return () => {
      if (subscription) subscription.remove();
    };
  }, [currentScreen, flashMode]);

  // Guía de voz inicial de la cámara.
  // Avisar cuando la cámara esté lista.
  useEffect(() => {
    if (currentScreen === 'camera') {
      stopSpeech();
      // Con lector de pantalla, "tocá dos veces" es la activación normal del lector.
      avisar('Cámara lista. Tocá dos veces la pantalla para sacar la foto');
    }
    // Solo al entrar a la cámara; no repetir si cambia el lector.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentScreen]);

  // Aviso periódico mientras se procesa la imagen. Se detiene solo al salir
  // de la pantalla de procesamiento (texto listo, error o vuelta al inicio).
  useEffect(() => {
    if (currentScreen !== 'processing') return;

    const intervalo = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      avisar(TEXTO_ESPERA);
    }, AVISO_PROCESANDO_MS);

    return () => clearInterval(intervalo);
  }, [currentScreen, avisar]);

  // Doble toque para capturar desde la cámara.
  // Con lector de pantalla, cada activación del lector (su doble toque) llega
  // como un único toque, así que se saca la foto directamente.
  const handleDoubleTapCamera = () => {
    stopSpeech();

    if (lectorActivo) {
      vibratePulse([0, 100, 50, 100]);
      avisar('Sacando la foto');
      takePicture();
      return;
    }

    const newTapCount = tapCount + 1;
    setTapCount(newTapCount);
    vibratePulse(50);

    if (newTapCount === 1) {
      speakText('Tocá de nuevo para capturar', { rate: 1.1 });

      const timeout = setTimeout(() => {
        setTapCount(0);
        speakText('Captura cancelada');
        vibratePulse(300);
      }, 2000);

      setTapTimeout(timeout);
    } else if (newTapCount === 2) {
      if (tapTimeout) clearTimeout(tapTimeout);

      setTapCount(0);
      speakText('Capturando foto');
      vibratePulse([0, 100, 50, 100]);
      takePicture();
    }
  };

  // Pausar o reanudar la lectura.
  const alternarLectura = () => {
    if (isPlaying) {
      lecturaIdRef.current++;
      stopSpeech();
      setIsPlaying(false);
      avisar('Audio pausado');
      vibratePulse(100);
    } else {
      // Por el motor de la app (no el lector), para que quede en la misma
      // cola que la lectura y no se pisen.
      speakText(
        lecturaFinalizadaRef.current
          ? 'Leyendo desde el principio'
          : 'Reanudando lectura'
      );
      playAudio();
    }
  };

  // Toque simple para pausar/reanudar.
  // Doble toque para volver a tomar una foto.
  // Con lector de pantalla: cada activación pausa o reanuda; para otra foto
  // se usa "tocar dos veces y mantener" o el menú de acciones del lector.
  const handleAudioScreenTouch = () => {
    if (lectorActivo) {
      alternarLectura();
      return;
    }

    const newTapCount = tapCount + 1;
    setTapCount(newTapCount);

    if (newTapCount === 1) {
      const timeout = setTimeout(() => {
        setTapCount(0);
        alternarLectura();
      }, 350);

      setTapTimeout(timeout);
    } else if (newTapCount === 2) {
      if (tapTimeout) clearTimeout(tapTimeout);

      setTapCount(0);
      retryCamera();
    }
  };

  // Limpiar texto y temporizador pendientes.
  const clearPendingPlayback = () => {
    pendingAudioRef.current = null;

    if (audioTimerRef.current !== null) {
      clearTimeout(audioTimerRef.current);
      audioTimerRef.current = null;
    }
  };

  // Procesar foto mediante OCR.
  const processPhoto = async (uri: string) => {
    const operacion = ++operacionRef.current;

    clearPendingPlayback();
    lecturaIdRef.current++;
    setIsPlaying(false);

    setPendingErrorOperation(null);
    errorPresentedRef.current = null;

    try {
      setPhoto(uri);
      setCurrentScreen('processing');
      stopSpeech();
      avisar(TEXTO_PROCESANDO);

      const text = await uploadImageForOCR(uri);

      // Ignorar resultados de operaciones anteriores.
      if (operacion !== operacionRef.current) return;

      if (!text.trim()) {
        throw new ErrorOCR('El OCR devolvió un texto vacío.', 'sin-texto');
      }

      // Cortar el aviso de espera para que la lectura empiece enseguida.
      stopSpeech();

      // Guardar el texto reconocido.
      setExtractedText(text);

      // Preparar la lectura desde el principio.
      textoLecturaRef.current = text;
      posicionLecturaRef.current = 0;
      lecturaFinalizadaRef.current = false;

      // Guardar la lectura hasta que Agora esté activa.
      pendingAudioRef.current = {
        operation: operacion,
        text,
      };

      setCurrentScreen('audio');
    } catch (error) {
      if (operacion !== operacionRef.current) return;

      console.error('[Agora] Error al procesar la imagen:', error);

      // El error se mostrará/avisará cuando Agora esté activa.
      errorPendienteRef.current = error;
      setPendingErrorOperation(operacion);
    }
  };

  // Capturar foto desde CameraView.
  const takePicture = async () => {
    if (!cameraRef.current) return;

    try {
      const picture = await cameraRef.current.takePictureAsync({
        quality: 0.6,
        base64: false,
      });

      if (picture) {
        await processPhoto(picture.uri);
      }
    } catch {
      avisar('No se pudo tomar la foto. Intentá nuevamente.');
      vibratePulse(300);
    }
  };

  // Captura mediante escáner de documentos.
  const scanWithScanner = async () => {
    try {
      speakText('Apuntá la cámara a la hoja. La foto se saca sola.');

      // require dentro de la función para evitar cargar el módulo nativo en Jest.
      const DocumentScanner =
        require('react-native-document-scanner-plugin').default;

      const { scannedImages } = await DocumentScanner.scanDocument({
        maxNumDocuments: 1,
        letUserAdjustCrop: false,
        croppedImageQuality: 80,
      });

      if (scannedImages && scannedImages.length > 0) {
        await processPhoto(scannedImages[0]);
      } else {
        speakText(
          'No se escaneó ninguna hoja. Tocá la pantalla para intentar de nuevo.'
        );
      }
    } catch {
      speakText('No se pudo abrir el escáner.');
    }
  };

  // Reproducir o reanudar el texto.
  const playAudio = useCallback(
    (textToSpeak?: string) => {
      // Si es un texto nuevo, comenzar desde el principio.
      if (textToSpeak !== undefined) {
        textoLecturaRef.current = textToSpeak;
        posicionLecturaRef.current = 0;
        lecturaFinalizadaRef.current = false;
      }

      const texto = textToSpeak ?? (textoLecturaRef.current || extractedText);

      if (!texto) return;

      textoLecturaRef.current = texto;

      // Si la lectura terminó, comenzar nuevamente.
      if (
        lecturaFinalizadaRef.current ||
        posicionLecturaRef.current >= texto.length
      ) {
        posicionLecturaRef.current = 0;
        lecturaFinalizadaRef.current = false;
      }

      const inicio = posicionLecturaRef.current;

      // El texto se lee en fragmentos cortos, todos encolados de una vez para que
      // no haya silencios entre ellos. Así no se supera el límite de caracteres
      // del motor de voz, y al reanudar se vuelve como mucho al comienzo del
      // fragmento en curso aunque el motor no informe la posición exacta.
      const fragmentos = fragmentarTexto(texto, inicio);

      if (fragmentos.length === 0) return;

      const lecturaActual = ++lecturaIdRef.current;
      const vigente = () =>
        lecturaActual === lecturaIdRef.current &&
        AppState.currentState === 'active';

      setIsPlaying(true);
      setLecturaTerminada(false);

      fragmentos.forEach((fragmento, indice) => {
        const esUltimo = indice === fragmentos.length - 1;

        speakText(texto.slice(fragmento.inicio, fragmento.fin), {
          rate: 1.2,

          // Guardar posición de lectura para poder reanudar.
          onBoundary: ({ charIndex }) => {
            if (!vigente()) return;

            posicionLecturaRef.current = Math.min(
              fragmento.fin,
              fragmento.inicio + charIndex
            );
          },

          onDone: () => {
            if (!vigente()) return;

            posicionLecturaRef.current = fragmento.fin;

            if (!esUltimo) return;

            lecturaFinalizadaRef.current = true;
            setIsPlaying(false);
            setLecturaTerminada(true);

            avisar(
              lectorActivo
                ? 'Lectura finalizada. Tocá dos veces para volver a escuchar, o tocá dos veces y mantené para tomar otra foto'
                : 'Lectura finalizada. Tocá una vez para volver a escuchar, o dos veces para tomar otra foto'
            );
          },
        });
      });
    },
    [extractedText, avisar, lectorActivo]
  );

  // Reproducir el texto pendiente al estar en primer plano.
  useEffect(() => {
    if (!appIsActive || currentScreen !== 'audio') return;

    const pending = pendingAudioRef.current;

    if (!pending) return;

    // Evitar programar más de una reproducción.
    if (audioTimerRef.current !== null) return;

    audioTimerRef.current = setTimeout(() => {
      audioTimerRef.current = null;

      if (AppState.currentState !== 'active') return;
      if (currentScreen !== 'audio') return;
      if (pending.operation !== operacionRef.current) return;

      // Consumir el pendiente antes de iniciar la lectura.
      pendingAudioRef.current = null;

      playAudio(pending.text);
    }, 350);

    return () => {
      if (audioTimerRef.current !== null) {
        clearTimeout(audioTimerRef.current);
        audioTimerRef.current = null;
      }
    };
  }, [appIsActive, currentScreen, playAudio]);

  // Volver a la pantalla inicial.
  const resetToInitial = () => {
    operacionRef.current++;
    lecturaIdRef.current++;

    clearPendingPlayback();

    if (tapTimeout !== null) {
      clearTimeout(tapTimeout);
      setTapTimeout(null);
    }

    setPendingErrorOperation(null);
    errorPresentedRef.current = null;

    textoLecturaRef.current = '';
    posicionLecturaRef.current = 0;
    lecturaFinalizadaRef.current = false;

    stopSpeech();
    setIsPlaying(false);
    setLecturaTerminada(false);

    setPhoto(null);
    setExtractedText('');
    setTapCount(0);
    setCurrentScreen('initial');

    avisar(
      lectorActivo
        ? 'Volviendo al inicio. Tocá dos veces la pantalla para abrir la cámara'
        : 'Volviendo al inicio. Tocá la pantalla para abrir la cámara'
    );
    vibratePulse(150);
  };

  // Volver a la cámara para tomar otra foto.
  const retryCamera = useCallback(() => {
    operacionRef.current++;
    lecturaIdRef.current++;

    clearPendingPlayback();

    if (tapTimeout !== null) {
      clearTimeout(tapTimeout);
      setTapTimeout(null);
    }

    setPendingErrorOperation(null);
    errorPresentedRef.current = null;

    textoLecturaRef.current = '';
    posicionLecturaRef.current = 0;
    lecturaFinalizadaRef.current = false;

    stopSpeech();
    setIsPlaying(false);
    setLecturaTerminada(false);

    setPhoto(null);
    setExtractedText('');
    setTapCount(0);

    setCurrentScreen(CAPTURE_MODE === 'deteccion' ? 'deteccion' : 'camera');

    vibratePulse([0, 100, 50, 100]);
  }, [tapTimeout]);

  // Gestionar errores del OCR cuando Agora vuelve a estar activa.
  useEffect(() => {
    if (!appIsActive || pendingErrorOperation === null) return;

    const operacion = pendingErrorOperation;

    // Ignorar errores de operaciones antiguas.
    if (operacion !== operacionRef.current) {
      setPendingErrorOperation(null);
      return;
    }

    // Evitar presentar el mismo error más de una vez.
    if (errorPresentedRef.current === operacion) return;

    errorPresentedRef.current = operacion;
    setPendingErrorOperation(null);

    retryCamera();

    // Mensaje según lo que falló (sin texto, sin internet, servidor dormido...).
    avisar(mensajeDeError(errorPendienteRef.current));
    errorPendienteRef.current = null;
    vibratePulse(300);
  }, [appIsActive, pendingErrorOperation, retryCamera, avisar]);

  // Permiso de cámara.
  if (!permission) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#fff" />
      </View>
    );
  }

  // Toda la pantalla es el botón: una persona ciega no tiene que buscarlo.
  if (!permission.granted) {
    const bloqueado = !permission.canAskAgain;
    return (
      <TouchableOpacity
        style={styles.fullScreenOverlay}
        onPress={pedirPermiso}
        activeOpacity={0.9}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel={
          bloqueado
            ? 'Permiso de cámara desactivado. Abrir la configuración para activarlo'
            : 'Dar permiso de cámara. Agora lo necesita para leer textos'
        }
      >
        <View style={styles.gradientBackground}>
          <View style={styles.cameraIconCircle}>
            <Text style={styles.cameraIcon}>📷</Text>
          </View>

          <Text style={styles.instructionText}>
            {bloqueado
              ? 'Tocá la pantalla para abrir la configuración y activar el permiso de cámara'
              : 'Tocá la pantalla para dar permiso de cámara'}
          </Text>
        </View>
      </TouchableOpacity>
    );
  }

  // PANTALLA INICIAL.
  if (currentScreen === 'initial') {
    return (
      <TouchableOpacity
        style={styles.fullScreenOverlay}
        onPress={() => {
          vibratePulse(100);

          if (CAPTURE_MODE === 'escaner') {
            scanWithScanner();
          } else if (CAPTURE_MODE === 'deteccion') {
            setCurrentScreen('deteccion');
          } else {
            setCurrentScreen('camera');
          }
        }}
        activeOpacity={0.9}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel={
          lectorActivo
            ? 'Abrir la cámara'
            : 'Tocá cualquier parte de la pantalla para abrir la cámara'
        }
      >
        <View style={styles.gradientBackground}>
          <View style={styles.cameraIconCircle}>
            <Text style={styles.cameraIcon}>📷</Text>
          </View>

          <Text style={styles.instructionText}>
            Tocá cualquier parte de la pantalla para abrir la cámara
          </Text>
        </View>
      </TouchableOpacity>
    );
  }

  // PANTALLA CÁMARA.
  if (currentScreen === 'camera') {
    return (
      <View style={styles.container}>
        <CameraView
          style={styles.camera}
          facing="back"
          ref={cameraRef}
          flash={flashMode}
        />

        <TouchableOpacity
          style={styles.fullScreenOverlay}
          onPress={handleDoubleTapCamera}
          activeOpacity={0.8}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel={
            lectorActivo
              ? 'Sacar la foto'
              : 'Tocá dos veces la pantalla para sacar la foto'
          }
        >
          <View style={styles.cameraOverlay}>
            <View style={styles.tapIndicator}>
              <Text style={styles.tapIndicatorText}>
                {tapCount === 0
                  ? 'TOCÁ 2 VECES PARA CAPTURAR'
                  : 'TOCÁ UNA VEZ MÁS'}
              </Text>
            </View>
          </View>
        </TouchableOpacity>
      </View>
    );
  }

  // PANTALLA PROCESANDO.
  if (currentScreen === 'processing') {
    return (
      <View style={styles.container}>
        <View style={styles.gradientBackground}>
          <Text style={styles.processingText}>Procesando imagen...</Text>

          {photo && (
            <Image source={{ uri: photo }} style={styles.processingImage} />
          )}

          <ActivityIndicator
            size="large"
            color="#4A90E2"
            style={styles.processingSpinner}
          />
        </View>
      </View>
    );
  }

  // PANTALLA AUDIO.
  if (currentScreen === 'audio') {
    return (
      <TouchableOpacity
        style={styles.fullScreenOverlay}
        onPress={handleAudioScreenTouch}
        // Con lector: "tocar dos veces y mantener" llega como pulsación larga.
        onLongPress={lectorActivo ? retryCamera : undefined}
        activeOpacity={0.9}
        accessible={true}
        accessibilityRole="button"
        accessibilityLabel={
          lectorActivo
            ? lecturaTerminada
              ? 'Lectura finalizada. Tocá dos veces para volver a escuchar. Tocá dos veces y mantené para tomar otra foto'
              : `Lectura ${isPlaying ? 'en curso' : 'en pausa'}. Tocá dos veces para pausar o reanudar. Tocá dos veces y mantené para tomar otra foto`
            : lecturaTerminada
              ? 'Lectura finalizada. Un toque para volver a escuchar. Dos toques para tomar otra foto'
              : 'Un toque para pausar o reproducir. Dos toques para tomar otra foto'
        }
        // Acciones del menú del lector de pantalla (y el toque mágico de VoiceOver).
        accessibilityActions={[
          {
            name: 'activate',
            label: lecturaTerminada ? 'Volver a escuchar' : 'Pausar o reanudar',
          },
          {
            name: 'magicTap',
            label: lecturaTerminada ? 'Volver a escuchar' : 'Pausar o reanudar',
          },
          { name: 'otraFoto', label: 'Tomar otra foto' },
        ]}
        onAccessibilityAction={(event) => {
          switch (event.nativeEvent.actionName) {
            case 'activate':
            case 'magicTap':
              alternarLectura();
              break;
            case 'otraFoto':
              retryCamera();
              break;
          }
        }}
      >
        <View style={styles.gradientBackground}>
          <View style={styles.audioIconCircle}>
            <Text style={styles.audioIcon}>{isPlaying ? '⏸' : '▶️'}</Text>
          </View>

          <Text style={styles.audioStatus}>
            {isPlaying
              ? 'Leyendo texto...'
              : lecturaTerminada
                ? 'Lectura finalizada'
                : 'Pausado'}
          </Text>

          <Text style={styles.instructionSubtext}>
            {lecturaTerminada
              ? '• 1 toque: Volver a escuchar'
              : '• 1 toque: Pausar / Reanudar'}
            {'\n'}• 2 toques: Tomar otra foto
          </Text>

          {extractedText ? (
            <View style={styles.textPreviewContainer}>
              <Text style={styles.textPreview} numberOfLines={4}>
                {extractedText}
              </Text>
            </View>
          ) : null}
        </View>
      </TouchableOpacity>
    );
  }

  // PANTALLA DETECCIÓN.
  if (currentScreen === 'deteccion') {
    // require acá adentro para evitar cargar los módulos nativos en Jest.
    const DeteccionPrueba = require('./DeteccionPrueba').default;

    return (
      <DeteccionPrueba
        onCapture={(uri: string) => processPhoto(uri)}
        lectorActivo={lectorActivo}
      />
    );
  }

  return null;
}