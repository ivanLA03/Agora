import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * Indica si hay un lector de pantalla activo (TalkBack en Android, VoiceOver en iOS).
 *
 * Con un lector activo, un toque solo selecciona y el doble toque activa. Por eso
 * la app no puede contar toques propios: cada activación del lector llega como
 * un único `onPress`, y las acciones extra se ofrecen como acciones de accesibilidad.
 */
export function useLectorDePantalla(): boolean {
  const [activo, setActivo] = useState(false);

  useEffect(() => {
    let vigente = true;

    AccessibilityInfo.isScreenReaderEnabled()
      .then((valor) => {
        if (vigente) setActivo(valor);
      })
      .catch(() => {});

    const suscripcion = AccessibilityInfo.addEventListener(
      'screenReaderChanged',
      (valor) => setActivo(valor)
    );

    return () => {
      vigente = false;
      suscripcion.remove();
    };
  }, []);

  return activo;
}
