import { CameraView, useCameraPermissions } from 'expo-camera';
import { LightSensor } from 'expo-sensors';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Image,
  Platform,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { CAPTURE_MODE, GUIDANCE_STEPS } from '../constants/config';
import { pingBackend, uploadImageForOCR } from '../services/ocrService';
import { speakText, stopSpeech, vibratePulse } from '../services/ttsService';
import styles from './AgoraStyles';

type Screen = 'initial' | 'camera' | 'processing' | 'audio' | 'deteccion';

export default function Agora() {
  const [permission, requestPermission] = useCameraPermissions();
  const [currentScreen, setCurrentScreen] = useState<Screen>('initial');
  const [photo, setPhoto] = useState<string | null>(null);
  const [extractedText, setExtractedText] = useState<string>('');
  const [isPlaying, setIsPlaying] = useState(false);
  const cameraRef = useRef<CameraView>(null);

  const [flashMode, setFlashMode] = useState<'off' | 'on'>('off');
  const [hasSeenGuidance, setHasSeenGuidance] = useState<boolean>(false);
  const [tapCount, setTapCount] = useState<number>(0);
  const [tapTimeout, setTapTimeout] = useState<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    pingBackend();
  }, []);

  // 🔙 Botón físico / gesto de volver (Aviso por voz + regreso seguro sin salir de la app)
  useEffect(() => {
    const onBackPress = () => {
      if (currentScreen !== 'initial') {
        resetToInitial();
        return true;
      }
      return false;
    };

    const backHandler = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => backHandler.remove();
  }, [currentScreen]);

  // Sensor de luz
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

  // Guía de voz inicial
  useEffect(() => {
    if (currentScreen === 'camera' && !hasSeenGuidance) {
      setHasSeenGuidance(true);
      startGuidance();
    } else if (currentScreen === 'camera' && hasSeenGuidance) {
      speakText('Cámara lista. Toca dos veces la pantalla para capturar');
    }
  }, [currentScreen]);

  const startGuidance = () => {
    let stepIndex = 0;
    const runStep = () => {
      if (stepIndex >= GUIDANCE_STEPS.length) {
        vibratePulse([0, 100, 100, 100]);
        return;
      }
      speakText(GUIDANCE_STEPS[stepIndex].message, {
        rate: 1.2,
        onDone: () => {
          stepIndex++;
          setTimeout(runStep, 400);
        },
      });
      vibratePulse(100);
    };
    runStep();
  };

  // 👆 Doble toque universal para capturar en la cámara
  const handleDoubleTapCamera = () => {
    stopSpeech();
    const newTapCount = tapCount + 1;
    setTapCount(newTapCount);
    vibratePulse(50);

    if (newTapCount === 1) {
      speakText('Toca de nuevo para capturar', { rate: 1.1 });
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

  // 🔊 Doble toque universal en pantalla de Audio (1 toque = pausar/reproducir, 2 toques = nueva foto)
  const handleAudioScreenTouch = () => {
    const newTapCount = tapCount + 1;
    setTapCount(newTapCount);

    if (newTapCount === 1) {
      const timeout = setTimeout(() => {
        setTapCount(0);
        // Acción de 1 solo toque: Alternar Pausa / Reproducción
        if (isPlaying) {
          stopSpeech();
          setIsPlaying(false);
          speakText('Audio pausado');
          vibratePulse(100);
        } else {
          speakText('Reanudando lectura');
          playAudio();
        }
      }, 350);
      setTapTimeout(timeout);
    } else if (newTapCount === 2) {
      if (tapTimeout) clearTimeout(tapTimeout);
      setTapCount(0);
      // Acción de 2 toques: Volver a la cámara de inmediato
      retryCamera();
    }
  };

  const processPhoto = async (uri: string) => {
  try {
    setPhoto(uri);
    setCurrentScreen('processing');
    stopSpeech();

    const text = await uploadImageForOCR(uri);
    setExtractedText(text);
    setCurrentScreen('audio');

    setTimeout(() => {
      playAudio(text);
    }, 500);

  } catch (error) {
    speakText('No se pudo procesar la imagen. Intenta nuevamente.');
    vibratePulse(300);

    setTimeout(() => {
      resetToInitial();
    }, 3000);
  }
};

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
  } catch (error) {
    speakText('No se pudo tomar la foto. Intenta nuevamente.');
    vibratePulse(300);
  }
};

const scanWithScanner = async () => {
  try {
    speakText('Apuntá la cámara a la hoja. La foto se saca sola.');
    // require dentro de la función: así Jest no carga el módulo nativo
    const DocumentScanner = require('react-native-document-scanner-plugin').default;
    const { scannedImages } = await DocumentScanner.scanDocument({
      maxNumDocuments: 1,
      letUserAdjustCrop: false,
      croppedImageQuality: 80,
    });
    if (scannedImages && scannedImages.length > 0) {
      await processPhoto(scannedImages[0]);
    } else {
      speakText('No se escaneó ninguna hoja. Tocá la pantalla para intentar de nuevo.');
    }
  } catch {
    speakText('No se pudo abrir el escáner.');
  }
};

  const playAudio = (textToSpeak?: string) => {
    const text = textToSpeak || extractedText;
    if (!text) return;
    setIsPlaying(true);
    speakText(text, {
      rate: 1.2,
      onDone: () => {
        setIsPlaying(false);
        speakText('Lectura finalizada. Toca dos veces para tomar otra foto');
      },
    });
  };

  const resetToInitial = () => {
    stopSpeech();
    setIsPlaying(false);
    setPhoto(null);
    setExtractedText('');
    setTapCount(0);
    setCurrentScreen('initial');
    speakText('Volviendo al inicio. Toca la pantalla para abrir la cámara');
    vibratePulse(150);
  };

  const retryCamera = () => {
    stopSpeech();
    setIsPlaying(false);
    setPhoto(null);
    setExtractedText('');
    setTapCount(0);
    setCurrentScreen('camera');
    speakText('Cámara lista. Toca dos veces para capturar');
    vibratePulse([0, 100, 50, 100]);
  };

  if (!permission) return <View style={styles.loadingContainer}><ActivityIndicator size="large" color="#fff" /></View>;
  if (!permission.granted) return <View style={styles.permissionContainer}><TouchableOpacity style={styles.permissionButton} onPress={requestPermission}><Text style={styles.permissionButtonText}>Conceder permiso</Text></TouchableOpacity></View>;

  // 📱 PANTALLA INICIAL: Toda la pantalla es un botón gigante
  if (currentScreen === 'initial') {
    return (
      <TouchableOpacity
        style={styles.fullScreenOverlay}
        onPress={() => {
        vibratePulse(100);
        if (CAPTURE_MODE === 'escaner') scanWithScanner();
        else if (CAPTURE_MODE === 'deteccion') setCurrentScreen('deteccion');
        else setCurrentScreen('camera');
  }}
        activeOpacity={0.9}
        accessible={true}
        accessibilityLabel="Toca cualquier parte de la pantalla para abrir la cámara"
      >
        <View style={styles.gradientBackground}>
          <View style={styles.cameraIconCircle}>
            <Text style={styles.cameraIcon}>📷</Text>
          </View>
          <Text style={styles.instructionText}>
            Toca cualquier parte de la pantalla para abrir la cámara
          </Text>
        </View>
      </TouchableOpacity>
    );
  }

  // 📷 PANTALLA CÁMARA: Captura por doble toque en cualquier parte
  if (currentScreen === 'camera') {
    return (
      <View style={styles.container}>
        <CameraView style={styles.camera} facing="back" ref={cameraRef} flash={flashMode} />
        <TouchableOpacity
          style={styles.fullScreenOverlay}
          onPress={handleDoubleTapCamera}
          activeOpacity={0.8}
          accessible={true}
          accessibilityLabel="Toca dos veces la pantalla para capturar la foto"
        >
          <View style={styles.cameraOverlay}>
            <View style={styles.tapIndicator}>
              <Text style={styles.tapIndicatorText}>
                {tapCount === 0 ? 'TOCA 2 VECES PARA CAPTURAR' : 'TOCA UNA VEZ MÁS'}
              </Text>
            </View>
          </View>
        </TouchableOpacity>
      </View>
    );
  }

  // ⏳ PANTALLA PROCESANDO
  if (currentScreen === 'processing') {
    return (
      <View style={styles.container}>
        <View style={styles.gradientBackground}>
          <Text style={styles.processingText}>Procesando imagen...</Text>
          {photo && <Image source={{ uri: photo }} style={styles.processingImage} />}
          <ActivityIndicator size="large" color="#4A90E2" style={styles.processingSpinner} />
        </View>
      </View>
    );
  }

  // 🔊 PANTALLA AUDIO: Toda la pantalla reacciona a toques simples o dobles
  if (currentScreen === 'audio') {
    return (
      <TouchableOpacity
        style={styles.fullScreenOverlay}
        onPress={handleAudioScreenTouch}
        activeOpacity={0.9}
        accessible={true}
        accessibilityLabel="Un toque para pausar o reproducir. Dos toques para tomar otra foto"
      >
        <View style={styles.gradientBackground}>
          <View style={styles.audioIconCircle}>
            <Text style={styles.audioIcon}>{isPlaying ? '⏸' : '▶️'}</Text>
          </View>
          <Text style={styles.audioStatus}>
            {isPlaying ? 'Leyendo texto...' : 'Pausado'}
          </Text>
          <Text style={styles.instructionSubtext}>
            • 1 toque: Pausar / Reanudar{'\n'}• 2 toques: Tomar otra foto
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

  if (currentScreen === 'deteccion') {
    // require acá adentro: así Jest no carga los módulos nativos
    const DeteccionPrueba = require('./DeteccionPrueba').default;
    return <DeteccionPrueba />;
  }

  return null;
}