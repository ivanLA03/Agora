describe('4. Pruebas de Rendimiento', () => {
  it('debe medir el tiempo de transición entre captura y procesamiento', async () => {
    const startTime = Date.now();

    // Simula captura
    await element(by.text('TOCA 2 VECES PARA CAPTURAR')).multiTap(2);

    // Espera la pantalla de procesamiento
    await waitFor(element(by.text('Procesando imagen...')))
      .toBeVisible()
      .withTimeout(1000);

    const duration = Date.now() - startTime;
    // Validar que la transición sea menor a 1 segundo
    expect(duration).toBeLessThan(1000);
  });
});