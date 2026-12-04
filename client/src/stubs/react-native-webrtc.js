// Web stub — react-native-webrtc is Android/iOS only.
// On web, the VoiceContext checks Platform.OS and never calls these.
export const mediaDevices = {
  getUserMedia: () => Promise.reject(new Error('WebRTC not supported on web')),
};
export const RTCPeerConnection = function () {
  throw new Error('WebRTC not supported on web');
};
export default {};
