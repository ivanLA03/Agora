import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { AppState, BackHandler, Platform } from 'react-native';
import { LightSensor } from 'expo-sensors';
import Agora from '../Agora';
import { speakText, stopSpeech, vibratePulse } from '../../services/ttsService';
import { ErrorOCR, uploadImageForOCR } from '../../services/ocrService';

// La primera vez que se corre, Jest tarda en preparar los archivos: se da más tiempo para que no falle por eso.
jest.setTimeout(20000);

// Todo lo que depende del celular se reemplaza por versiones falsas:
// la cámara, el detector, el sensor de luz, la voz, la vibración y el servidor.
const mockCamara = { props: null as any, sacarFoto: jest.fn() };

jest.mock('expo-camera', () => {
  const React = require('react');
  const CameraView = React.forwardRef(function CameraView(props: any, ref: any) {
    mockCamara.props = props; // se guardan las propiedades para ver si el flash está prendido
    React.useImperativeHandle(ref, () => ({ takePictureAsync: mockCamara.sacarFoto }));
    return null;
  });
  return { CameraView, useCameraPermissions: () => [{ granted: true }, jest.fn()] };
});

jest.mock('expo-sensors', () => ({
  LightSensor: { isAvailableAsync: jest.fn(), addListener: jest.fn(), setUpdateInterval: jest.fn() },
}));

jest.mock('../../services/ttsService', () => ({
  speakText: jest.fn(),
  stopSpeech: jest.fn(),
  vibratePulse: jest.fn(),
}));

jest.mock('../../services/ocrService', () => ({
  ...jest.requireActual('../../services/ocrService'), // ErrorOCR es el de verdad
  pingBackend: jest.fn(),
  uploadImageForOCR: jest.fn(),
}));

// La app usa hoy la detección automática ('deteccion'). El modo 'camara' (sacar la foto
// con dos toques) sigue en el código: las pruebas que lo necesitan usan abrirCamara().
jest.mock('../../constants/config', () => ({ ...jest.requireActual('../../constants/config') }));
const config = jest.requireMock('../../constants/config');

// El detector usa la cámara y OpenCV, que no existen en Jest: se reemplaza por un cartel
// y se guarda onCapture para simular que encontró la hoja y sacó la foto.
const mockDetector = { props: null as any };
jest.mock('../DeteccionPrueba', () => {
  const React = require('react');
  const { Text } = require('react-native');
  function DetectorFalso(props: any) {
    mockDetector.props = props;
    return React.createElement(Text, null, 'DETECTOR');
  }
  return { __esModule: true, default: DetectorFalso };
});

const hablar = speakText as jest.Mock;
const frenarVoz = stopSpeech as jest.Mock;
const vibrar = vibratePulse as jest.Mock;
const subirFoto = uploadImageForOCR as jest.Mock;
const sensorDisponible = LightSensor.isAvailableAsync as jest.Mock;
const sensorEscucha = LightSensor.addListener as jest.Mock;

const AVISO_INICIO = 'Tocá cualquier parte de la pantalla para abrir la cámara';
const AVISO_CAMARA = 'Cámara lista. Tocá dos veces la pantalla para sacar la foto';
const CARTEL_CAMARA = /^TOCÁ (2 VECES|UNA VEZ)/;

let botonVolverEscucha: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  Platform.OS = 'android';
  AppState.currentState = 'active'; // la app está abierta en pantalla
  sensorDisponible.mockResolvedValue(false);
  sensorEscucha.mockImplementation(() => ({ remove: jest.fn() }));
  mockCamara.sacarFoto.mockResolvedValue({ uri: 'file:///foto.jpg' });
  subirFoto.mockResolvedValue('Texto de prueba');
  botonVolverEscucha = jest.spyOn(BackHandler, 'addEventListener').mockImplementation(() => ({ remove: jest.fn() }) as any);
});

afterEach(() => {
  botonVolverEscucha.mockRestore();
  jest.useRealTimers();
});

// ---------- Ayudas ----------
const esperar = async () => { await act(async () => { await Promise.resolve(); }); };
const pasar = async (ms: number) => { await act(async () => { jest.advanceTimersByTime(ms); }); };
const botonVolver = () => botonVolverEscucha.mock.calls.at(-1)![1] as () => boolean;
const ultimoValorDelSensor = () => sensorEscucha.mock.calls.at(-1)![0] as (d: { illuminance: number }) => void;

async function abrir(modo: 'deteccion' | 'camara') {
  config.CAPTURE_MODE = modo;
  const pantalla = await render(<Agora />);
  await fireEvent.press(pantalla.getByText(AVISO_INICIO));
  return pantalla;
}
const abrirDetector = () => abrir('deteccion');
const abrirCamara = () => abrir('camara');

async function sacarFoto(pantalla: Awaited<ReturnType<typeof abrir>>) {
  await fireEvent.press(pantalla.getByText(CARTEL_CAMARA));
  await fireEvent.press(pantalla.getByText(CARTEL_CAMARA));
  await esperar();
}
// El detector encontró la hoja y sacó la foto solo
async function detectarHoja() {
  await act(async () => { mockDetector.props.onCapture('file:///foto.jpg'); });
}
async function llegarALaLectura() {
  await detectarHoja();
  await pasar(350); // la lectura arranca 350 ms después de recibir el texto
}

// ---------- Abrir la cámara ----------
test('UNI-TOQUES-01 al abrir la app dice cómo empezar, y un toque abre la detección automática', async () => {
  const pantalla = await abrirDetector();
  expect(hablar).toHaveBeenCalledTimes(1);
  expect(hablar).toHaveBeenCalledWith(AVISO_INICIO);
  expect(vibrar).toHaveBeenCalledWith(100);
  expect(pantalla.getByText('DETECTOR')).toBeTruthy();
});

test('UNI-TOQUES-02 en modo cámara avisa que está lista, también la segunda vez que se abre', async () => {
  const pantalla = await abrirCamara();
  expect(hablar).toHaveBeenLastCalledWith(AVISO_CAMARA);
  await act(async () => { botonVolver()(); });
  hablar.mockClear();
  await fireEvent.press(pantalla.getByText(AVISO_INICIO));
  expect(hablar).toHaveBeenCalledTimes(1);
  expect(hablar).toHaveBeenCalledWith(AVISO_CAMARA);
});

// ---------- Toques en la cámara (modo cámara) ----------
test('UNI-TOQUES-03 un solo toque pide el segundo y, si no llega en 2 segundos, cancela la captura', async () => {
  const pantalla = await abrirCamara();
  hablar.mockClear();
  await fireEvent.press(pantalla.getByText(CARTEL_CAMARA));
  expect(hablar).toHaveBeenCalledWith('Tocá de nuevo para capturar', expect.anything());
  expect(pantalla.getByText('TOCÁ UNA VEZ MÁS')).toBeTruthy();
  expect(mockCamara.sacarFoto).not.toHaveBeenCalled();

  await pasar(2000);
  expect(hablar).toHaveBeenLastCalledWith('Captura cancelada');
  expect(vibrar).toHaveBeenLastCalledWith(300);
  expect(pantalla.getByText('TOCÁ 2 VECES PARA CAPTURAR')).toBeTruthy();
});

test('UNI-TOQUES-04 dos toques seguidos sacan la foto y no queda la cancelación pendiente', async () => {
  const pantalla = await abrirCamara();
  await sacarFoto(pantalla);
  expect(hablar).toHaveBeenCalledWith('Capturando foto');
  expect(mockCamara.sacarFoto).toHaveBeenCalledWith({ quality: 0.6, base64: false });

  hablar.mockClear();
  await pasar(2000);
  expect(hablar).not.toHaveBeenCalledWith('Captura cancelada');
});

// ---------- De la foto a la lectura ----------
test('UNI-TOQUES-05 cuando se detecta la hoja envía la foto al servidor y lee el texto que vuelve', async () => {
  let responder!: (texto: string) => void;
  subirFoto.mockReturnValue(new Promise<string>((r) => { responder = r; }));
  const pantalla = await abrirDetector();
  await detectarHoja();

  // Mientras el servidor trabaja se ve la pantalla de "Procesando"
  expect(pantalla.getByText('Procesando imagen...')).toBeTruthy();
  expect(hablar).toHaveBeenLastCalledWith('Procesando imagen');
  expect(subirFoto).toHaveBeenCalledWith('file:///foto.jpg');

  await act(async () => { responder('Traer la autorización firmada para el viaje'); });
  expect(pantalla.getByText('Traer la autorización firmada para el viaje')).toBeTruthy();

  await pasar(350);
  expect(hablar).toHaveBeenLastCalledWith('Traer la autorización firmada para el viaje', expect.objectContaining({ rate: 1.2 }));
  expect(pantalla.getByText('Leyendo texto...')).toBeTruthy();
});

test('UNI-TOQUES-06 si el servidor no responde, lo dice en voz alta y vuelve a la detección', async () => {
  const errores = jest.spyOn(console, 'error').mockImplementation(() => {});
  subirFoto.mockRejectedValue(new ErrorOCR('El servidor no responde.', 'sin-respuesta'));
  const pantalla = await abrirDetector();
  await detectarHoja();
  errores.mockRestore();

  expect(hablar).toHaveBeenLastCalledWith(
    'El servidor está tardando en responder. Puede estar despertando. Intentá de nuevo en unos segundos.'
  );
  expect(vibrar).toHaveBeenLastCalledWith(300);
  expect(pantalla.getByText('DETECTOR')).toBeTruthy(); // lista para intentar de nuevo
});

// ---------- Toques en la pantalla de audio ----------
test('UNI-TOQUES-07 en la pantalla de audio, un toque pausa la lectura', async () => {
  const pantalla = await abrirDetector();
  await llegarALaLectura();
  frenarVoz.mockClear();

  await fireEvent.press(pantalla.getByText('Leyendo texto...'));
  await pasar(350); // se espera por si viene un segundo toque
  expect(frenarVoz).toHaveBeenCalledTimes(1);
  expect(hablar).toHaveBeenLastCalledWith('Audio pausado');
  expect(pantalla.getByText('Pausado')).toBeTruthy();
});

test('UNI-TOQUES-08 en la pantalla de audio, dos toques vuelven a la detección sin pausar', async () => {
  const pantalla = await abrirDetector();
  await llegarALaLectura();

  await fireEvent.press(pantalla.getByText('Leyendo texto...'));
  await fireEvent.press(pantalla.getByText('Leyendo texto...'));
  expect(pantalla.getByText('DETECTOR')).toBeTruthy();

  hablar.mockClear();
  await pasar(350);
  expect(hablar).not.toHaveBeenCalledWith('Audio pausado');
});

// ---------- Sensor de luz (modo cámara) ----------
test('UNI-TOQUES-09 con poca luz prende el flash y avisa', async () => {
  sensorDisponible.mockResolvedValue(true);
  await abrirCamara();
  await esperar();
  expect(mockCamara.props.flash).toBe('off');

  hablar.mockClear();
  await act(async () => { ultimoValorDelSensor()({ illuminance: 50 }); });
  expect(mockCamara.props.flash).toBe('on');
  expect(hablar).toHaveBeenCalledWith('Luz baja detectada. Activando flash automáticamente');
  expect(vibrar).toHaveBeenCalledWith(200);
});

test('UNI-TOQUES-10 con luz intermedia no cambia el flash, y con buena luz lo apaga y avisa', async () => {
  sensorDisponible.mockResolvedValue(true);
  await abrirCamara();
  await esperar();
  await act(async () => { ultimoValorDelSensor()({ illuminance: 50 }); }); // prende el flash
  await esperar();

  hablar.mockClear();
  await act(async () => { ultimoValorDelSensor()({ illuminance: 120 }); }); // entre 100 y 150: no hace nada
  expect(mockCamara.props.flash).toBe('on');
  expect(hablar).not.toHaveBeenCalled();

  await act(async () => { ultimoValorDelSensor()({ illuminance: 200 }); });
  expect(mockCamara.props.flash).toBe('off');
  expect(hablar).toHaveBeenCalledWith('Buena iluminación detectada');
});

// ---------- Botón volver ----------
test('UNI-TOQUES-11 el botón volver desde la detección vuelve al inicio sin cerrar la app', async () => {
  const pantalla = await abrirDetector();
  hablar.mockClear();

  let loManejaLaApp: boolean | undefined;
  await act(async () => { loManejaLaApp = botonVolver()(); });
  expect(loManejaLaApp).toBe(true); // true: la app maneja el botón y no se cierra
  expect(hablar).toHaveBeenCalledWith('Volviendo al inicio. Tocá la pantalla para abrir la cámara');
  expect(pantalla.getByText(AVISO_INICIO)).toBeTruthy();

  // Ya en la pantalla inicial, deja que el celular cierre la app
  expect(botonVolver()()).toBe(false);
});
