import { Platform } from 'react-native';

export const colors = {
  cream: '#FFF6E5',
  card: '#FBEFD8',
  beige: '#F3E2C2',
  border: '#E6D2AA',
  green: '#2E7D32',
  greenDark: '#1B5E20',
  greenLight: '#DDEFC9',
  brown: '#7A5230',
  brownDark: '#4E342E',
  text: '#3B2A1A',
  muted: '#7A6652',
  red: '#C62828',
  redLight: '#FDE7E4',
  white: '#FFFFFF',
  amber: '#B26A00',
};

export const font = { small: 15, body: 18, h2: 22, title: 28, big: 38 };

/**
 * Cross-platform shadow.
 *
 * On Android/iOS: React Native shadow* props + elevation.
 * On Web: only boxShadow (react-native-web v0.19+ removed shadow* support).
 *
 * Spreading this object into a StyleSheet.create entry or inline style works
 * correctly on all platforms without deprecation warnings.
 */
export const shadow: Record<string, any> = Platform.OS === 'web'
  ? {
      boxShadow: '0px 3px 8px rgba(91, 58, 18, 0.14)',
    }
  : {
      shadowColor: '#5B3A12',
      shadowOpacity: 0.14,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
      elevation: 3,
    };
