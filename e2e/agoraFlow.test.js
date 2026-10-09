describe('3. Pruebas Funcionales - Flujo accesible de Agora', () => {
  beforeAll(async () => {
    await device.launchApp({ newInstance: true });
  });

  it('CP01: Debe permitir la entrada a la cámara mediante toque de pantalla completa', async () => {
    await expect(
      element(
        by.text('Toca cualquier parte de la pantalla para abrir la cámara')
      )
    ).toBeVisible();

    await element(
      by.text('Toca cualquier parte de la pantalla para abrir la cámara')
    ).tap();

    await expect(element(by.text('TOCA 2 VECES PARA CAPTURAR'))).toBeVisible();
  });

  it('CP02: Debe responder al gesto de volver sin salir de la aplicación', async () => {
    await device.pressBack();
    await expect(
      element(
        by.text('Toca cualquier parte de la pantalla para abrir la cámara')
      )
    ).toBeVisible();
  });
});