import React from 'react';

export default function ManeuverGlyph({
  iconKind = 'straight',
  exitNumber = null,
  size = 68,
  color = '#ffffff',
}) {
  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 64 64" width={size} height={size} fill="none">
        {iconKind === 'roundabout' && (
          <>
            <path
              d="M32 58 V45"
              stroke={color}
              strokeWidth="6"
              strokeLinecap="round"
            />
            <circle
              cx="32"
              cy="31"
              r="14"
              stroke={color}
              strokeWidth="6"
            />
            <path
              d="M43 21 L54 10 M54 10 H43 M54 10 V21"
              stroke="#66bb9a"
              strokeWidth="6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        )}

        {iconKind === 'left' && (
          <path
            d="M42 56 V32 C42 26 38 22 32 22 H14 M14 22 L24 12 M14 22 L24 32"
            stroke={color}
            strokeWidth="6.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {iconKind === 'sharp-left' && (
          <path
            d="M44 56 V24 L16 44 M16 44 L18 30 M16 44 L30 45"
            stroke={color}
            strokeWidth="6.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {iconKind === 'slight-left' && (
          <path
            d="M38 56 V36 L20 14 M20 14 H33 M20 14 V27"
            stroke={color}
            strokeWidth="6.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {iconKind === 'right' && (
          <path
            d="M22 56 V32 C22 26 26 22 32 22 H50 M50 22 L40 12 M50 22 L40 32"
            stroke={color}
            strokeWidth="6.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {iconKind === 'sharp-right' && (
          <path
            d="M20 56 V24 L48 44 M48 44 L46 30 M48 44 L34 45"
            stroke={color}
            strokeWidth="6.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {iconKind === 'slight-right' && (
          <path
            d="M26 56 V36 L44 14 M44 14 H31 M44 14 V27"
            stroke={color}
            strokeWidth="6.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {iconKind === 'uturn' && (
          <path
            d="M44 56 V26 C44 17 38 12 31 12 C24 12 18 17 18 26 V46 M18 46 L10 37 M18 46 L26 37"
            stroke={color}
            strokeWidth="6.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {iconKind === 'arrive' && (
          <>
            <path
              d="M32 10 C22 10 15 17 15 26 C15 38 32 54 32 54 C32 54 49 38 49 26 C49 17 42 10 32 10 Z"
              stroke="#66bb9a"
              strokeWidth="6"
              fill="rgba(102,187,154,0.2)"
            />
            <circle cx="32" cy="26" r="6" fill={color} />
          </>
        )}

        {(iconKind === 'straight' || !iconKind) && (
          <path
            d="M32 56 V12 M32 12 L20 24 M32 12 L44 24"
            stroke={color}
            strokeWidth="6.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>

      {iconKind === 'roundabout' && exitNumber && (
        <span
          className="absolute text-xs font-black rounded-full px-1.5 py-0.5 leading-none"
          style={{
            background: '#11253c',
            color: '#f3dfae',
            border: '1.5px solid #f3dfae',
          }}
        >
          {exitNumber}ª
        </span>
      )}
    </div>
  );
}
