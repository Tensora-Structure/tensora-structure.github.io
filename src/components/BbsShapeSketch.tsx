import React from 'react';

interface BbsShapeSketchProps {
  shapeCode: number;
  stirrupConfig?: 'circular' | '2L' | '4L' | '6L' | '8L';
  memberKind?: 'Beam' | 'Column';
}

export const BbsShapeSketch: React.FC<BbsShapeSketchProps> = ({ shapeCode, stirrupConfig, memberKind }) => {
  const strokeColor = '#1e3a8a';
  const innerColor = '#0f766e';
  const sw = 3.5;

  let content: React.ReactNode;
  switch (shapeCode) {
    case 20: // Straight bar (centered at y=30)
      content = (
        <line x1="12" y1="30" x2="88" y2="30" stroke={strokeColor} strokeWidth={sw} strokeLinecap="round" />
      );
      break;
    case 11: // L-Bar (single 90° bend)
      content = (
        <path
          d="M 16 14 L 16 39 Q 16 45 22 45 L 86 45"
          fill="none"
          stroke={strokeColor}
          strokeWidth={sw}
          strokeLinecap="round"
        />
      );
      break;
    case 37: // 180-degree hooks (centered vertically & horizontally)
      content = (
        <path
          d="M 20 38 A 8 8 0 0 1 12 30 A 8 8 0 0 1 20 22 L 80 22 A 8 8 0 0 1 88 30 A 8 8 0 0 1 80 38"
          fill="none"
          stroke={strokeColor}
          strokeWidth={sw}
          strokeLinecap="round"
        />
      );
      break;
    case 21: // U-bar alias (IS 2502: 21 / 41)
    case 41: // U-bar / 90-degree hooks upwards
      content = (
        <path
          d="M 16 14 L 16 39 Q 16 45 22 45 L 78 45 Q 84 45 84 39 L 84 14"
          fill="none"
          stroke={strokeColor}
          strokeWidth={sw}
          strokeLinecap="round"
        />
      );
      break;
    case 24: // Cranked bar / Z-shape (centered around 50,30)
      content = (
        <path
          d="M 16 12 L 16 24 Q 16 30 22 30 L 78 30 Q 84 30 84 36 L 84 48"
          fill="none"
          stroke={strokeColor}
          strokeWidth={sw}
          strokeLinecap="round"
        />
      );
      break;
    case 51: // Closed stirrup alias
    case 61: // Closed stirrup / tie (supports 2L / 4L / 6L / 8L / circular hoop)
      if (stirrupConfig === 'circular') {
        content = (
          <>
            <circle cx="50" cy="30" r="20" fill="none" stroke={strokeColor} strokeWidth={sw} />
            <path d="M 36 16 L 44 24 M 33 20 L 41 28" fill="none" stroke={strokeColor} strokeWidth="2.8" strokeLinecap="round" />
          </>
        );
      } else {
        content = (
          <>
            <path
              d="M 24 12 L 76 12 Q 82 12 82 18 L 82 42 Q 82 48 76 48 L 24 48 Q 18 48 18 42 L 18 18 Q 18 12 24 12"
              fill="none"
              stroke={strokeColor}
              strokeWidth={sw}
              strokeLinecap="round"
            />
            <path d="M 24 12 L 34 22 M 18 18 L 28 28" fill="none" stroke={strokeColor} strokeWidth="2.8" strokeLinecap="round" />
            {stirrupConfig === '4L' && (
              memberKind === 'Beam' ? (
                <rect x="37" y="13" width="26" height="34" rx="2" fill="none" stroke={innerColor} strokeWidth="2.2" strokeDasharray="3,2" />
              ) : (
                <polygon points="50,13 80,30 50,47 20,30" fill="none" stroke={innerColor} strokeWidth="2.2" strokeDasharray="3,2" />
              )
            )}
            {stirrupConfig === '6L' && (
              <>
                <rect x="30" y="13" width="24" height="34" rx="2" fill="none" stroke={innerColor} strokeWidth="2" strokeDasharray="3,2" />
                <rect x="46" y="13" width="24" height="34" rx="2" fill="none" stroke="#7c3aed" strokeWidth="2" strokeDasharray="3,2" />
              </>
            )}
            {stirrupConfig === '8L' && (
              <>
                <rect x="26" y="13" width="18" height="34" rx="2" fill="none" stroke={innerColor} strokeWidth="1.8" strokeDasharray="2.5,1.5" />
                <rect x="41" y="13" width="18" height="34" rx="2" fill="none" stroke="#7c3aed" strokeWidth="1.8" strokeDasharray="2.5,1.5" />
                <rect x="56" y="13" width="18" height="34" rx="2" fill="none" stroke={innerColor} strokeWidth="1.8" strokeDasharray="2.5,1.5" />
              </>
            )}
          </>
        );
      }
      break;
    default:
      return <span className="text-[10px] font-mono text-blue-900 font-bold">Code {shapeCode}</span>;
  }

  return (
    <svg viewBox="0 0 100 60" className="w-full h-full block" preserveAspectRatio="xMidYMid meet">
      {content}
    </svg>
  );
};
