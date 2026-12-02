import * as Speech from 'expo-speech';
import { Vibration } from 'react-native';
import { speakText, stopSpeech, vibratePulse } from '../ttsService';

// No se usa el parlante ni el motor de vibración del celular: se reemplazan por funciones
// falsas para ver con qué datos las llama ttsService.
jest.mock('expo-speech', () => ({
  speak: jest.fn(),
  stop: jest.fn(),
}));

const speak = Speech.speak as jest.Mock;
const stop = Speech.stop as jest.Mock;
const vibrate = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => {});

beforeEach(() => {
  jest.clearAllMocks();
});

test('UNI-VOZ-01 habla en español y a velocidad normal si no se indica otra cosa', () => {
  speakText('Bienvenido a Agora');
  expect(speak).toHaveBeenCalledTimes(1);
  expect(speak).toHaveBeenCalledWith('Bienvenido a Agora', expect.objectContaining({ language: 'es-ES', rate: 1.0 }));
});

test('UNI-VOZ-02 respeta la velocidad que se le pide', () => {
  speakText('Lectura lenta', { rate: 0.85 });
  expect(speak).toHaveBeenCalledWith('Lectura lenta', expect.objectContaining({ rate: 0.85 }));
});


test('UNI-VOZ-03 stopSpeech corta la voz', () => {
  stopSpeech();
  expect(stop).toHaveBeenCalledTimes(1);
  expect(speak).not.toHaveBeenCalled();
});

