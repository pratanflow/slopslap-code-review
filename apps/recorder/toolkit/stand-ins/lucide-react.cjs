// Any icon by its name, as an empty square. The bundler copies the prototype of a CommonJS module, so that it finds
// names that are not listed.
const { createElement } = require('react');

const icons = new Map();
function find(name) {
  if (typeof name !== 'string' || !/^[A-Z]/.test(name)) return undefined;
  if (!icons.has(name)) {
    const Icon = ({ size = 16, className, 'aria-label': label }) =>
      createElement('svg', { width: size, height: size, className, 'aria-label': label, 'aria-hidden': label ? undefined : true });
    icons.set(name, Icon);
  }
  return icons.get(name);
}
module.exports = Object.create(new Proxy({}, { get: (_, name) => find(name) }));
