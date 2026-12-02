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

// El detector usa módulos nativos que no existen en Jest: se reemplaza por un cartel.
jest.mock('../DeteccionPrueba', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: () => React.createElement(Text, null, 'DETECTOR'),
  };
});

describe('2. Pruebas de Integración - <Agora />', () => {
  it('debe renderizar la pantalla inicial de accesibilidad', async () => {
    const { getByText } = await render(<Agora />);
    expect(
      getByText('Tocá cualquier parte de la pantalla para abrir la cámara')
    ).toBeTruthy();
  });

  it('debe abrir la detección de la hoja al presionar cualquier parte en el inicio', async () => {
    const { getByText } = await render(<Agora />);
    const touchArea = getByText(
      'Tocá cualquier parte de la pantalla para abrir la cámara'
    );

    await fireEvent.press(touchArea);

    expect(getByText('DETECTOR')).toBeTruthy();
  });
});
