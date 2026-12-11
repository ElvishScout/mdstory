// `handlebars/runtime.js` resolves to the package's stub typings, which declare
// an empty module. The runtime exposes the same namespace as the full build
// minus the compiler, and `Handlebars` is already global through `handlebars`.
declare module "handlebars/runtime.js" {
  export = Handlebars;
}
