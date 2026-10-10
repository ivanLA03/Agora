import { StyleSheet } from 'react-native';

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
  },
  gradientBackground: {
    flex: 1,
    backgroundColor: '#121212',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#121212',
  },
  permissionContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    backgroundColor: '#121212',
  },
  permissionButton: {
    backgroundColor: '#4A90E2',
    paddingVertical: 16,
    paddingHorizontal: 32,
    borderRadius: 12,
  },
  permissionButtonText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: 'bold',
  },
  cameraIconCircle: {
    width: 140,
    height: 140,
    borderRadius: 70,
    backgroundColor: '#4A90E2',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 30,
  },
  cameraIcon: {
    fontSize: 60,
  },
  instructionText: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '600',
    textAlign: 'center',
    lineHeight: 30,
  },
  instructionSubtext: {
    color: '#AAAAAA',
    fontSize: 18,
    textAlign: 'center',
    marginTop: 20,
    lineHeight: 26,
  },
  camera: {
    flex: 1,
    width: '100%',
  },
  fullScreenOverlay: {
    ...StyleSheet.absoluteFillObject,
  },
  cameraOverlay: {
    flex: 1,
    justifyContent: 'flex-start',
    alignItems: 'center',
    paddingTop: 60,
  },
  tapIndicator: {
    backgroundColor: 'rgba(0,0,0,0.85)',
    paddingVertical: 18,
    paddingHorizontal: 24,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#4A90E2',
  },
  tapIndicatorText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  processingText: {
    color: '#FFFFFF',
    fontSize: 24,
    fontWeight: 'bold',
    marginBottom: 24,
  },
  processingImage: {
    width: 220,
    height: 220,
    borderRadius: 12,
    marginBottom: 24,
  },
  processingSpinner: {
    marginVertical: 10,
  },
  audioIconCircle: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: '#4A90E2',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
  },
  audioIcon: {
    fontSize: 50,
  },
  audioStatus: {
    color: '#FFFFFF',
    fontSize: 24,
    fontWeight: 'bold',
  },
  textPreviewContainer: {
    backgroundColor: '#222222',
    padding: 16,
    borderRadius: 12,
    width: '100%',
    marginTop: 30,
    borderLeftWidth: 4,
    borderLeftColor: '#4A90E2',
  },
  textPreview: {
    color: '#E0E0E0',
    fontSize: 16,
    lineHeight: 22,
  },
});

export default styles;