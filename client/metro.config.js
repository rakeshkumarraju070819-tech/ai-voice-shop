const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

// On web, replace native-only modules with no-op stubs so the bundle compiles.
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web') {
    if (moduleName === 'react-native-webrtc') {
      return {
        filePath: path.resolve(__dirname, 'src/stubs/react-native-webrtc.js'),
        type: 'sourceFile',
      };
    }
    if (moduleName === 'react-native-incall-manager') {
      return {
        filePath: path.resolve(__dirname, 'src/stubs/react-native-incall-manager.js'),
        type: 'sourceFile',
      };
    }
    if (moduleName === 'expo-secure-store') {
      return {
        filePath: path.resolve(__dirname, 'src/stubs/expo-secure-store.js'),
        type: 'sourceFile',
      };
    }
  }
  // Fall through to default resolution for everything else.
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
