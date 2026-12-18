// The fonts almost every page needs. The browser fetches them before it has
// read the CSS. All other files in app/fonts.css load only when a page uses them.
const FONT_FILES = [
  'inter-latin.woff2',
  'playfair-display-italic-latin.woff2',
  'playfair-display-latin.woff2',
  'jetbrains-mono-latin.woff2',
  'noto-sans-myanmar-myanmar.woff2',
  'noto-serif-myanmar-400.woff2',
  'noto-serif-myanmar-500.woff2',
  'noto-serif-myanmar-700.woff2',
];

export default function FontPreloads() {
  return (
    <>
      {FONT_FILES.map((file) => (
        <link key={file} rel="preload" href={`/fonts/${file}`} as="font" type="font/woff2" crossOrigin="anonymous" />
      ))}
    </>
  );
}
