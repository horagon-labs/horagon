// Remotion's bundler serves an imported font file as a URL.
declare module '*.woff2' {
  const url: string
  export default url
}
