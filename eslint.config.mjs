// Flat ESLint config (ESLint 9) dla Next.js 16.
// eslint-config-next 16+ nie obsługuje już FlatCompat/eslintrc –
// importujemy gotowe flat config bezpośrednio.
import coreWebVitals from 'eslint-config-next/core-web-vitals';
import typescript from 'eslint-config-next/typescript';

const eslintConfig = [
  ...coreWebVitals,
  ...typescript,
  {
    rules: {
      // `any` jest w tym kodzie świadomym, praktycznym stylem (payloade API
      // są niestabilne); bezpieczeństwo typów pilnuje `tsc --strict`.
      // Trzymamy to jako warning, żeby `npm run lint` nie padało na stylistyce.
      '@typescript-eslint/no-explicit-any': 'warn',
      // Nowa reguła (react-hooks v7): setState w effectach to w tym kodzie
      // świadome synchronizowanie stanu pochodnego – warning, nie error.
      'react-hooks/set-state-in-effect': 'warn',
    },
  },
  {
    // Wygenerowany kod OpenAPI – bez lintowania
    ignores: [
      'src/ti/**',
      'src/ti-inventory-client/**',
      '.next/**',
      'node_modules/**',
    ],
  },
];

export default eslintConfig;
