/*
 * Fonctions de JavaScript récentes absentes des moteurs de webOS 5 : Node 8
 * (scripts d'extraction, dans leur bac à sable) et Chromium 68 (interface).
 */
(function () {
  if (typeof globalThis === 'undefined') {
    var root = typeof window !== 'undefined' ? window : this;
    Object.defineProperty(root, 'globalThis', { value: root, configurable: true, writable: true });
  }
  function add(target, name, value) {
    if (!target[name]) Object.defineProperty(target, name, { value: value, configurable: true, writable: true });
  }
  // Groupes nommés `(?<nom>…)` : retirés du motif, puis rendus dans `groups`.
  var Native = RegExp;
  var named = false;
  try { named = !!new Native('(?<a>.)').exec('x').groups; } catch (e) {}
  function strip(source) {
    var names = {}, out = '', count = 0, inClass = false;
    for (var i = 0; i < source.length; i++) {
      var c = source.charAt(i);
      if (c === '\\') { out += c + source.charAt(++i); continue; }
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '(' && !inClass) {
        var m = /^\(\?<([A-Za-z_$][\w$]*)>/.exec(source.slice(i));
        if (m) { names[m[1]] = ++count; out += '('; i += m[0].length - 1; continue; }
        if (source.charAt(i + 1) !== '?') count++;
      }
      out += c;
    }
    return { source: out, names: names };
  }
  function withNames(source, flags, names) {
    var re = new Native(source, flags);
    Object.defineProperty(re, '__names', { value: names });
    Object.defineProperty(re, 'exec', { value: function (text) {
      var m = Native.prototype.exec.call(this, text);
      if (m) { m.groups = {}; for (var n in names) m.groups[n] = m[names[n]]; }
      return m;
    } });
    return re;
  }
  if (!named) {
    var Patched = function RegExp(pattern, flags) {
      if (typeof pattern === 'string' && /\(\?<[A-Za-z_$]/.test(pattern)) {
        var s = strip(pattern);
        return withNames(s.source, flags, s.names);
      }
      return new Native(pattern, flags);
    };
    Patched.prototype = Native.prototype;
    Object.defineProperty(Native.prototype, 'constructor', { value: Patched, configurable: true, writable: true });
    globalThis.RegExp = Patched;
  }
  if (!Symbol.asyncIterator) Object.defineProperty(Symbol, 'asyncIterator', { value: Symbol('Symbol.asyncIterator') });
  add(Object, 'fromEntries', function (entries) {
    var out = {};
    for (var e of entries) out[e[0]] = e[1];
    return out;
  });
  add(Object, 'hasOwn', function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); });
  add(Array.prototype, 'flat', function (depth) {
    var d = depth === undefined ? 1 : depth;
    return this.reduce(function (out, v) {
      return out.concat(Array.isArray(v) && d > 1 ? v.flat(d - 1) : v);
    }, []);
  });
  add(Array.prototype, 'flatMap', function (fn, self) { return this.map(fn, self).flat(); });
  add(Array.prototype, 'at', function (i) { return this[i < 0 ? this.length + i : i]; });
  add(String.prototype, 'at', function (i) { return this[i < 0 ? this.length + i : i]; });
  add(String.prototype, 'trimStart', function () { return this.replace(/^\s+/, ''); });
  add(String.prototype, 'trimEnd', function () { return this.replace(/\s+$/, ''); });
  add(String.prototype, 'replaceAll', function (from, to) {
    return from instanceof RegExp ? this.replace(from, to) : this.split(from).join(typeof to === 'function' ? to(from) : to);
  });
  add(String.prototype, 'matchAll', function (re) {
    var flags = re.flags.indexOf('g') < 0 ? re.flags + 'g' : re.flags;
    var r = re.__names ? withNames(re.source, flags, re.__names) : new Native(re.source, flags);
    var text = String(this), out = [], m;
    while ((m = r.exec(text))) {
      out.push(m);
      if (m[0] === '') r.lastIndex++;
    }
    return out[Symbol.iterator]();
  });
  add(Promise, 'allSettled', function (list) {
    return Promise.all(Array.from(list).map(function (p) {
      return Promise.resolve(p).then(
        function (value) { return { status: 'fulfilled', value: value }; },
        function (reason) { return { status: 'rejected', reason: reason }; }
      );
    }));
  });
  add(Promise, 'any', function (list) {
    var all = Array.from(list);
    return new Promise(function (resolve, reject) {
      var left = all.length;
      if (!left) reject(new Error('All promises were rejected'));
      all.forEach(function (p) {
        Promise.resolve(p).then(resolve, function () { if (--left === 0) reject(new Error('All promises were rejected')); });
      });
    });
  });
  add(Promise.prototype, 'finally', function (fn) {
    return this.then(
      function (v) { return Promise.resolve(fn()).then(function () { return v; }); },
      function (e) { return Promise.resolve(fn()).then(function () { throw e; }); }
    );
  });
}).call(this);
