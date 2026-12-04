import React from 'react';
import Svg, { Circle, Path, Polygon, Rect } from 'react-native-svg';

/** Decorative village landscape: sun, fields, thatched hut and trees. */
export default function VillageScene({ height = 90 }: { height?: number }) {
  return (
    <Svg width="100%" height={height} viewBox="0 0 360 100" preserveAspectRatio="xMidYMax slice">
      <Circle cx="285" cy="38" r="17" fill="#FFD27A" />
      <Path d="M0 70 Q90 42 180 68 T360 60 L360 100 L0 100Z" fill="#D5E6B0" />
      <Path d="M0 86 Q120 62 240 83 T360 78 L360 100 L0 100Z" fill="#9DC373" />
      <Rect x="46" y="62" width="42" height="24" fill="#E7C48F" />
      <Polygon points="40,62 67,42 94,62" fill="#B5532D" />
      <Rect x="61" y="70" width="11" height="16" fill="#6D4C2F" />
      <Rect x="300" y="62" width="5" height="22" fill="#6D4C2F" />
      <Circle cx="302" cy="56" r="15" fill="#4E8F3A" />
      <Rect x="20" y="70" width="4" height="16" fill="#6D4C2F" />
      <Circle cx="22" cy="65" r="10" fill="#5E9C45" />
      <Rect x="215" y="68" width="30" height="17" fill="#EAD2A3" />
      <Polygon points="211,68 230,54 249,68" fill="#C0643A" />
    </Svg>
  );
}
