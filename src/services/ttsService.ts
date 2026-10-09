import * as Speech from 'expo-speech';
import { Vibration } from 'react-native';

export function speakText(text: string, options?: { rate?: number; onDone?: () => void }) {
  Speech.speak(text, {
    language: 'es-ES',
    rate: options?.rate ?? 1.0,
    onDone: options?.onDone,
  });
}

export function stopSpeech() {
  Speech.stop();
}

export function vibratePulse(pattern: number | number[] = 100) {
  Vibration.vibrate(pattern);
}