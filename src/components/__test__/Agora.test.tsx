import React from 'react';
import { render, fireEvent } from '@testing-library/react-native';
import Agora from '../Agora';

// Mocks de Expo
jest.mock('expo-camera', () => ({
  useCameraPermissions: () => [{ granted: true }, jest.fn()],
  CameraView: 'CameraView',
}));

jest.mock('expo-speech', () => ({
  speak: jest.fn(),
  stop: jest.fn(),
}));

jest.mock('expo-sensors', () => ({
  LightSensor: {
    isAvailableAsync: jest.fn().mockResolvedValue(false),
    addListener: jest.fn(),
    setUpdateInterval: jest.fn(),
  },
}));

describe('2. Pruebas de Integración - <Agora />', () => {
  it('debe renderizar la pantalla inicial de accesibilidad', async () => {
    const { getByText } = await render(<Agora />);
    expect(
      getByText('Tocá cualquier parte de la pantalla para abrir la cámara')
    ).toBeTruthy();
  });

  it('debe cambiar al visor de la cámara al presionar cualquier parte en el inicio', async () => {
    const { getByText } = await render(<Agora />);
    const touchArea = getByText(
      'Tocá cualquier parte de la pantalla para abrir la cámara'
    );

    await fireEvent.press(touchArea);

    expect(getByText('TOCÁ 2 VECES PARA CAPTURAR')).toBeTruthy();
  });
});