// Off unless SUGGESTIONS=on (MSP-19), independent of every other feature.
export const suggestionsOn = env => env?.SUGGESTIONS === 'on';
export * from '../../public/suggest.js';
