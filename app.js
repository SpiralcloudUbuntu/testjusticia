/* app.js — TestJusticia
   Motor de test, simulación, corrección, repaso de fallos y estadísticas.
   Regla dura: solo entran en el pool las preguntas con respuesta OFICIAL. */

/* "Muy falladas" = falladas MAS de 3 veces (es decir, 4 o mas). Pedido por Guti el 05/10/2026. */
const UMBRAL_MUY_FALLADAS = 3;

/* Version visible en Ajustes. Subir junto con CACHE_NAME de sw.js. */
const APP_VERSION = 'v32';

const AJUSTES_DEF = {
  testN: 25,
  simN: 100,
  simMin: 0,
  penal: 0,
  correccionInmediata: false,
  barajar: true,
  oscuro: false,
  trampas: false,
  letra: 'normal'
};

const App = {
  bancos: [],
  banco: null,
  sesion: null,
  ajustes: null,
  historial: [],
  porPregunta: {},
  fallos: [],
  examenesHechos: {},
  cfg: null,
  exCfg: null,
  ofFiltro: 'todos',
  _vistaTest: 'portada',
  _timer: null,
  _cronoFin: 0,

  /* ================= arranque ================= */

  init() {
    if (typeof pdfjsLib !== 'undefined') {
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
    }
    // La cuenta es GLOBAL (sin sufijo): decide de qué espacio de datos se lee.
    // 'senor' = Señor de las Pruebas (Guti). Usa las claves de siempre, así que
    // los datos que ya existían se conservan intactos.
    this.cuenta = DB.get('cuenta', 'senor') || 'senor';
    this.cargarEstado();

    this.banco = this.bancos[0] || null;

    this.leerAjustesUI();
    this.aplicarTema();
    this._memFiltro = 'hoy';
    this._histFiltro = 'todos';
    this.cargarMemoria();
    this.pintarInicio();
    this.pintarStats();
    this.pintarMemoria();
    this.pintarListaTests();
    this.pintarSugerencias();
    this.enganchar();
    this.initSync();
    this.vigilarActualizaciones();
    this.prepararInstalacion();
    this.vistaTest('portada');

    const guardada = this.dget('sesion', null);
    if (guardada && Array.isArray(guardada.preguntas) && guardada.preguntas.length) {
      // Al reabrir la app, el test que estaba en curso pasa a "a medias":
      // se ve en Resultados y se puede continuar desde ahí.
      this.sesion = guardada;
      this.pausarSesion();
    }
  },

  /* ---------- cuentas (espacios de datos separados) ---------- */

  sufijoCuenta() {
    return (this.cuenta && this.cuenta !== 'senor') ? ':' + this.cuenta : '';
  },

  nombreCuenta() {
    return this.cuenta === 'carolina' ? 'Carolina' : 'Señor de las Pruebas';
  },

  dget(k, d) { return DB.get(k + this.sufijoCuenta(), d); },
  dset(k, v) { return DB.set(k + this.sufijoCuenta(), v); },
  ddel(k) { return DB.del(k + this.sufijoCuenta()); },

  dborrarTodo() {
    try {
      Object.keys(localStorage)
        .filter((k) => k.startsWith(DB.PREFIX))
        .forEach((k) => {
          const esCarolina = k.endsWith(':carolina');
          const esSenor = !k.endsWith(':carolina') && !k.endsWith(':senor');
          if (this.cuenta === 'carolina' ? esCarolina : esSenor) localStorage.removeItem(k);
        });
    } catch (e) { console.error(e); }
  },

  /* Carga todo el estado de la cuenta activa. */
  cargarEstado() {
    this.ajustes = Object.assign({}, AJUSTES_DEF, this.dget('ajustes', {}) || {});
    this.filtroFuente = this.dget('filtroFuente', 'todas') || 'todas';
    this.historial = this.dget('historial', []) || [];
    this.porPregunta = this.dget('porPregunta', {}) || {};
    this.fallos = this.dget('fallos', []) || [];
    this.examenesHechos = this.dget('examenesHechos', {}) || {};
    this.cfg = Object.assign({ n: 25, min: 0, conjunto: 'todas' }, this.dget('cfg', {}) || {});
    this.mem = null;
    this.sesion = null;

    const importados = this.dget('bancos', []) || [];
    const base = Array.isArray(window.BANCOS) ? window.BANCOS : [];
    const vistos = new Set();
    this.bancos = base.concat(importados).filter((b) => {
      if (!b || !b.id || !Array.isArray(b.preguntas)) return false;
      if (vistos.has(b.id)) return false;
      vistos.add(b.id);
      return true;
    });
    this.aplicarEdiciones();
  },

  /* ================= gestión de preguntas ================= */

  /* Las ediciones viven aparte del banco (que es fijo, viene de banco.js).
     Se guardan por "banco#numero" y se aplican en memoria al arrancar. */
  aplicarEdiciones() {
    const ed = this.dget('ediciones', {}) || {};
    const ks = Object.keys(ed);
    if (!ks.length) return 0;
    let n = 0;
    (this.bancos || []).forEach((b) => {
      (b.preguntas || []).forEach((p) => {
        const o = ed[b.id + '#' + p.n];
        if (!o) return;
        if (o.enunciado != null) p.enunciado = o.enunciado;
        if (o.opciones) p.opciones = Object.assign({}, p.opciones || {}, o.opciones);
        if (o.correcta) p.correcta = o.correcta;
        if (o.bloque) p.bloque = o.bloque;
        if (o.ley != null) p.ley = o.ley;
        if (o.base != null) p.base = o.base;
        if (o.justificacion != null) p.justificacion = o.justificacion;
        n++;
      });
    });
    return n;
  },

  guardarEdicion(bancoId, num, cambios) {
    const ed = this.dget('ediciones', {}) || {};
    const k = bancoId + '#' + num;
    ed[k] = Object.assign({}, ed[k] || {}, cambios);
    this.dset('ediciones', ed);

    const b = (this.bancos || []).find((x) => x.id === bancoId);
    const p = b && (b.preguntas || []).find((x) => x.n === num);
    if (p) {
      if (cambios.enunciado != null) p.enunciado = cambios.enunciado;
      if (cambios.opciones) p.opciones = Object.assign({}, p.opciones || {}, cambios.opciones);
      if (cambios.correcta) p.correcta = cambios.correcta;
      if (cambios.bloque) p.bloque = cambios.bloque;
      if (cambios.ley != null) p.ley = cambios.ley;
      if (cambios.base != null) p.base = cambios.base;
      if (cambios.justificacion != null) p.justificacion = cambios.justificacion;
    }
    this.toast('Pregunta guardada');
  },

  cambiarCuenta(c) {
    if (!c || c === this.cuenta) return;
    if (this.sesion) {
      this.confirmar(
        'Tienes un test en curso. Al cambiar de cuenta se guardará como "a medias".',
        'Cambiar de cuenta',
        () => { this.pausarSesion(); this._cambiarCuenta(c); },
        () => { const s = document.getElementById('set-cuenta'); if (s) s.value = this.cuenta; },
        'Cambiar',
        'Cancelar'
      );
      return;
    }
    this._cambiarCuenta(c);
  },

  _cambiarCuenta(c) {
    this.cuenta = c;
    DB.set('cuenta', c);
    this.cargarEstado();
    this.banco = this.bancos[0] || null;
    this._memFiltro = 'hoy';
    this._histFiltro = 'todos';
    this.leerAjustesUI();
    this.aplicarTema();
    this.cargarMemoria();
    this.pintarInicio();
    this.pintarStats();
    this.pintarMemoria();
    this.pintarListaTests();
    this.vistaTest('portada');
    this.toast('Cuenta: ' + this.nombreCuenta());
  },

  enganchar() {
    document.querySelectorAll('.nav-btn').forEach((b) => {
      b.addEventListener('click', () => {
        if (b.dataset.tab) this.mostrarTab(b.dataset.tab);
        this.cerrarMenu();
      });
    });

    // Los chips de fuente del configurador tienen su propio manejador (más abajo).

    const mt = document.getElementById('menu-toggle');
    if (mt) mt.addEventListener('click', () => this.abrirMenu());
    const velo = document.getElementById('velo');
    if (velo) velo.addEventListener('click', () => this.cerrarMenu());
    this.$$('.js-ajustes').forEach((b) => b.addEventListener('click', () => this.abrirAjustes()));

    this.$$('[data-correccion]').forEach((b) => {
      b.addEventListener('click', () => this.setModo(b.dataset.correccion));
    });
    const chipM = document.getElementById('test-modo-chip');
    if (chipM) chipM.addEventListener('click', () => {
      this.setModo(this.ajustes.correccionInmediata ? 'examen' : 'estudio');
    });
    document.getElementById('btn-blanco').addEventListener('click', () => this.blanco());
    document.getElementById('btn-revision').addEventListener('click', () => this.toggleRevision());
    document.getElementById('btn-memorizar').addEventListener('click', () => this.memorizarActual());
    const btnTrampas = document.getElementById('btn-trampas');
    if (btnTrampas) btnTrampas.addEventListener('click', () => this.toggleTrampas());
    const btnDuda = document.getElementById('btn-duda');
    if (btnDuda) btnDuda.addEventListener('click', () => this.toggleDuda());

    const btnPausar = document.getElementById('btn-pausar');
    if (btnPausar) btnPausar.addEventListener('click', () => this.pausarYsalir());
    const btnEditP = document.getElementById('btn-editar-preg');
    if (btnEditP) btnEditP.addEventListener('click', () => this.abrirEditorPregunta());
    const mPreg = document.getElementById('modal-preg');
    if (mPreg) {
      mPreg.addEventListener('click', (e) => {
        if (e.target.id === 'modal-preg') this.cerrarEditorPregunta();
      });
      const c1 = document.getElementById('btn-cerrar-preg');
      if (c1) c1.addEventListener('click', () => this.cerrarEditorPregunta());
      const c2 = document.getElementById('btn-cancelar-preg');
      if (c2) c2.addEventListener('click', () => this.cerrarEditorPregunta());
      const c3 = document.getElementById('btn-guardar-preg');
      if (c3) c3.addEventListener('click', () => this.guardarEditorPregunta());
    }
    document.getElementById('btn-memoria-repasar').addEventListener('click', () => this.empezarMemoria());
    this.$$('#memoria-filtros [data-mem]').forEach((b) => {
      b.addEventListener('click', () => this.setMemFiltro(b.dataset.mem));
    });
    this.$$('#hist-filtros [data-hist]').forEach((b) => {
      b.addEventListener('click', () => this.setHistFiltro(b.dataset.hist));
    });
    this.$$('#rev-filtros [data-rev]').forEach((b) => {
      b.addEventListener('click', () => this.setRevFiltro(b.dataset.rev));
    });

    document.querySelectorAll('[data-modo]').forEach((b) => {
      b.addEventListener('click', () => this.empezar(b.dataset.modo));
    });

    document.getElementById('btn-ajustes').addEventListener('click', () => this.abrirAjustes());
    document.getElementById('btn-cerrar-ajustes').addEventListener('click', () => this.cerrarAjustes());
    document.getElementById('modal-ajustes').addEventListener('click', (e) => {
      if (e.target.id === 'modal-ajustes') this.cerrarAjustes();
    });

    document.getElementById('btn-siguiente').addEventListener('click', () => this.siguiente());
    document.getElementById('btn-anterior').addEventListener('click', () => this.anterior());
    document.getElementById('btn-finalizar').addEventListener('click', () => this.finalizar(false));
    document.getElementById('btn-abandonar').addEventListener('click', () => this.abandonar());
    document.getElementById('btn-repetir-fallos').addEventListener('click', () => this.empezar('fallos-sesion'));
    document.getElementById('btn-volver-inicio').addEventListener('click', () => this.mostrarTab('tab-inicio'));

    const bRepDudas = document.getElementById('btn-repetir-dudas');
    if (bRepDudas) bRepDudas.addEventListener('click', () => this.repasarDudasDeUltima());
    const bVerTodo = document.getElementById('btn-ver-completo');
    if (bVerTodo) bVerTodo.addEventListener('click', () => this.abrirVisor(null));
    const vCerrar = document.getElementById('visor-cerrar');
    if (vCerrar) vCerrar.addEventListener('click', () => this.cerrarVisor());
    this.$$('#visor-filtros [data-vf]').forEach((b) =>
      b.addEventListener('click', () => this.setFiltroVisor(b.dataset.vf)));
    const vAnt = document.getElementById('visor-ant');
    if (vAnt) vAnt.addEventListener('click', () => this.moverVisor(-1));
    const vSig = document.getElementById('visor-sig');
    if (vSig) vSig.addEventListener('click', () => this.moverVisor(1));

    document.getElementById('btn-exportar').addEventListener('click', () => this.exportar());
    document.getElementById('btn-importar').addEventListener('click', () => document.getElementById('file-import').click());
    document.getElementById('file-import').addEventListener('change', (e) => this.importar(e));
    document.getElementById('btn-importar-pdf').addEventListener('click', () => this.abrirImportPDF());
    document.getElementById('file-pdf').addEventListener('change', (e) => this.importarPDF(e));
    document.getElementById('btn-guardar-pdf').addEventListener('click', () => this.guardarBancoPDF());
    document.getElementById('btn-cerrar-pdf').addEventListener('click', () => this.cerrarModalPDF());
    document.getElementById('btn-cancelar-pdf').addEventListener('click', () => this.cerrarModalPDF());
    const pbl = document.getElementById('pdf-bloque');
    if (pbl) pbl.addEventListener('change', () => {
      const w = document.getElementById('pdf-caso-wrap');
      if (w && pbl.value === 'caso') w.classList.remove('hidden');
    });
    const mc = document.getElementById('modal-caso');
    if (mc) {
      mc.addEventListener('click', (e) => { if (e.target.id === 'modal-caso') this.cerrarCasoBanco(); });
      const c1 = document.getElementById('btn-cerrar-caso');
      if (c1) c1.addEventListener('click', () => this.cerrarCasoBanco());
      const c2 = document.getElementById('btn-cancelar-caso');
      if (c2) c2.addEventListener('click', () => this.cerrarCasoBanco());
      const c3 = document.getElementById('btn-guardar-caso');
      if (c3) c3.addEventListener('click', () => this.guardarCasoBanco());
    }
    document.getElementById('btn-actualizar').addEventListener('click', () => this.actualizarApp());
    document.getElementById('set-cuenta').addEventListener('change', (e) => this.cambiarCuenta(e.target.value));
    document.getElementById('inicio-empezar-falladas').addEventListener('click', () => this.empezarFalladasInicio());
    document.getElementById('inicio-empezar-memoria').addEventListener('click', () => this.empezarMemoria());
    const sl = document.getElementById('set-letra');
    if (sl) sl.addEventListener('change', () => this.guardarAjustesDesdeUI());
    const bc = document.getElementById('btn-cuenta');
    if (bc) bc.addEventListener('click', () => this.abrirAjustes());
    const bu = document.getElementById('btn-banner-update');
    if (bu) bu.addEventListener('click', () => this.actualizarApp());
    const bi = document.getElementById('btn-install');
    if (bi) bi.addEventListener('click', () => this.instalar());
    const bic = document.getElementById('btn-install-cerrar');
    if (bic) bic.addEventListener('click', () => this.cerrarBannerInstall());
    document.addEventListener('keydown', (e) => this.atajosTeclado(e));
    const ct = document.getElementById('caso-toggle');
    if (ct) ct.addEventListener('click', () => this.toggleCaso());
    const tpp = document.getElementById('btn-texto-pdf-procesar');
    if (tpp) tpp.addEventListener('click', () => this.procesarTextoPegado());
    const bocr = document.getElementById('btn-ocr-pdf');
    if (bocr) bocr.addEventListener('click', () => this.lanzarOCR());

    /* --- Gestión de preguntas --- */
    const gpdf = document.getElementById('btn-gestion-pdf');
    if (gpdf) gpdf.addEventListener('click', () => this.abrirImportPDF());
    const gvac = document.getElementById('btn-vaciar-preguntas');
    if (gvac) gvac.addEventListener('click', () => this.vaciarPreguntas());

    const sact = document.getElementById('btn-sy-activar');
    if (sact) sact.addEventListener('click', () => this.activarSync());
    const sdes = document.getElementById('btn-sy-desactivar');
    if (sdes) sdes.addEventListener('click', () => this.desactivarSync());

    const bSug = document.getElementById('btn-sug-enviar');
    if (bSug) bSug.addEventListener('click', () => this.enviarSugerencia());
    const gl = document.getElementById('ges-lista');
    if (gl) {
      gl.addEventListener('click', (e) => {
        const b = e.target.closest && e.target.closest('.ges-guardar');
        if (b) this.guardarDesdeItem(b.closest('.ges-item'));
        const bc = e.target.closest && e.target.closest('.ges-caso');
        if (bc) this.abrirCasoBanco(bc.dataset.caso);
      });
    }
    this.$$('#ges-bloque [data-bloque]').forEach((b) => b.addEventListener('click', () => {
      const f = this.gesFiltro();
      const x = b.dataset.bloque;
      const i = f.bloques.indexOf(x);
      if (i >= 0) {
        if (f.bloques.length === 1) { this.toast('Deja al menos un bloque marcado'); return; }
        f.bloques.splice(i, 1);
      } else {
        f.bloques.push(x);
      }
      f.limite = 25;
      this.pintarGestion();
    }));
    const gsel = document.getElementById('ges-ley');
    if (gsel) gsel.addEventListener('change', () => {
      this.gesFiltro().ley = gsel.value;
      this.gesFiltro().limite = 25;
      this.pintarGestion();
    });
    const gjust = document.getElementById('ges-just');
    if (gjust) gjust.addEventListener('change', () => {
      this.gesFiltro().just = gjust.value;
      this.gesFiltro().limite = 25;
      this.pintarGestion();
    });
    const gbus = document.getElementById('ges-buscar');
    if (gbus) {
      let gt = null;
      gbus.addEventListener('input', () => {
        clearTimeout(gt);
        gt = setTimeout(() => {
          this.gesFiltro().q = gbus.value;
          this.gesFiltro().limite = 25;
          this.pintarGestion();
        }, 250);
      });
    }
    const gmas = document.getElementById('ges-mas');
    if (gmas) gmas.addEventListener('click', () => {
      this.gesFiltro().limite += 25;
      this.pintarGestion();
    });
    ['btn-texto-pdf-cancelar', 'btn-cerrar-texto-pdf'].forEach((id) => {
      const b = document.getElementById(id);
      if (b) b.addEventListener('click', () => this.cerrarImportTexto());
    });
    const busc = document.getElementById('buscador');
    if (busc) {
      let t = null;
      busc.addEventListener('input', () => {
        clearTimeout(t);
        t = setTimeout(() => this.buscar(busc.value), 220);
      });
    }
    document.getElementById('btn-reset').addEventListener('click', () => this.reset());

    ['testN', 'simN', 'simMin', 'penal', 'correccionInmediata', 'barajar', 'oscuro'].forEach((k) => {
      const el = document.getElementById('set-' + this.idCampo(k));
      if (el) el.addEventListener('change', () => this.guardarAjustesDesdeUI());
    });

    /* --- portada del test: las dos opciones --- */
    const oCf = document.getElementById('opt-config');
    if (oCf) oCf.addEventListener('click', () => this.vistaTest('config'));
    const oCo = document.getElementById('opt-completo');
    if (oCo) oCo.addEventListener('click', () => this.vistaTest('completo'));
    const coV = document.getElementById('comp-volver');
    if (coV) coV.addEventListener('click', () => this.vistaTest('portada'));
    const exV = document.getElementById('ex-volver');
    if (exV) exV.addEventListener('click', () => this.vistaTest('completo'));
    const cfV = document.getElementById('cfg-volver');
    if (cfV) cfV.addEventListener('click', () => this.vistaTest('portada'));
    this.$$('#comp-fuente [data-comp-fuente]').forEach((b) =>
      b.addEventListener('click', () => { this._compFuente = b.dataset.compFuente; this.pintarCompletos(); }));
    this.$$('#comp-bloque [data-comp-bloque]').forEach((b) =>
      b.addEventListener('click', () => { this._compBloque = b.dataset.compBloque; this.pintarCompletos(); }));

    this.$$('[data-of-filtro]').forEach((b) => {
      b.addEventListener('click', () => this.setFiltroOficiales(b.dataset.ofFiltro));
    });

    /* --- configurador de test --- */
    const inpN = document.getElementById('cfg-n');
    if (inpN) inpN.addEventListener('change', () => {
      const max = this.contarConjunto(this.cfg.tipo) || 1;
      const v = Math.max(1, Math.min(parseInt(inpN.value, 10) || 1, max));
      this.setCfg('n', v);
    });
    this.$$('[data-cfg-n]').forEach((b) => b.addEventListener('click', () => {
      const max = this.contarConjunto(this.cfg.tipo) || 1;
      const v = b.dataset.cfgN === 'max' ? max : parseInt(b.dataset.cfgN, 10);
      this.setCfg('n', Math.max(1, Math.min(v, max)));
    }));
    this.$$('[data-cfg-min]').forEach((b) => b.addEventListener('click', () => {
      if (this.ajustes.correccionInmediata) { this.toast('En modo estudio no hay tiempo: cambia a modo examen'); return; }
      this.setCfg('min', parseInt(b.dataset.cfgMin, 10) || 0);
    }));

    this.$$('#cfg-bloque [data-bloque]').forEach((b) => b.addEventListener('click', () => {
      const x = b.dataset.bloque;
      const arr = Array.isArray(this.cfg.bloques) ? this.cfg.bloques.slice() : ['test', 'caso', 'informatica'];
      const i = arr.indexOf(x);
      if (i >= 0) {
        if (arr.length === 1) { this.toast('Debe quedar al menos un bloque marcado'); return; }
        arr.splice(i, 1);
      } else {
        arr.push(x);
      }
      this.cfg.bloques = arr;
      const max = this.contarConjunto(this.cfg.tipo) || 0;
      if (max) this.cfg.n = Math.max(1, Math.min(this.cfg.n || max, max));
      this.dset('cfg', this.cfg);
      this.pintarConfig();
    }));

    const selLey = document.getElementById('cfg-ley');
    if (selLey) selLey.addEventListener('change', () => {
      this.cfg.ley = selLey.value;
      const max = this.contarConjunto(this.cfg.tipo) || 0;
      if (max) this.cfg.n = Math.max(1, Math.min(this.cfg.n || max, max));
      this.dset('cfg', this.cfg);
      this.pintarConfig();
    });

    this.$$('#cfg-tipo [data-tipo]').forEach((b) => b.addEventListener('click', () => {
      const max = this.contarConjunto(b.dataset.tipo) || 0;
      if (!max) { this.toast('No hay preguntas de ese tipo con los filtros actuales'); return; }
      this.cfg.tipo = b.dataset.tipo;
      this.cfg.n = Math.max(1, Math.min(this.cfg.n || max, max));
      this.dset('cfg', this.cfg);
      this.pintarConfig();
    }));

    this.$$('#cfg-fuente [data-fuente]').forEach((b) => b.addEventListener('click', () => {
      this.cfg.fuente = b.dataset.fuente;
      const max = this.contarConjunto(this.cfg.tipo) || 0;
      if (max) this.cfg.n = Math.max(1, Math.min(this.cfg.n || max, max));
      this.dset('cfg', this.cfg);
      this.pintarConfig();
    }));

    const selEx = document.getElementById('cfg-examen');
    if (selEx) selEx.addEventListener('change', () => {
      this.cfg.examen = selEx.value;
      const max = this.contarConjunto(this.cfg.tipo) || 0;
      if (max) this.cfg.n = Math.max(1, Math.min(this.cfg.n || max, max));
      this.dset('cfg', this.cfg);
      this.pintarConfig();
    });

    const cfgGo = document.getElementById('cfg-empezar');
    if (cfgGo) cfgGo.addEventListener('click', () => this.empezarConfig());
    this.$$('#cfg-penal [data-penal]').forEach((b) => b.addEventListener('click', () => {
      this.setCfg('penal', parseFloat(b.dataset.penal) || 0);
    }));
    this.$$('#ex-penal [data-penal]').forEach((b) => b.addEventListener('click', () => {
      if (!this.exCfg) return;
      this.exCfg.penal = parseFloat(b.dataset.penal) || 0;
      this.pintarExamenCfg();
    }));

    /* --- examen oficial --- */
    this.$$('[data-ex-min]').forEach((b) => b.addEventListener('click', () => {
      if (this.ajustes.correccionInmediata) { this.toast('En modo estudio no hay tiempo: cambia a modo examen'); return; }
      this.exCfg = Object.assign({}, this.exCfg, { min: parseInt(b.dataset.exMin, 10) || 0 });
      this.pintarExamenCfg();
    }));
    const exGo = document.getElementById('ex-empezar');
    if (exGo) exGo.addEventListener('click', () => this.empezarExamen());

    this.pintarSegModo();
  },

  idCampo(k) {
    return { testN: 'test-n', simN: 'sim-n', simMin: 'sim-min', penal: 'penal', correccionInmediata: 'correccion-inmediata', barajar: 'barajar', oscuro: 'oscuro' }[k];
  },

  /* ================= utilidades ================= */

  $(sel) { return document.querySelector(sel); },
  $$(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); },

  toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => t.classList.add('hidden'), 2400);
  },

  barajar(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  },

  pct(ok, total) { return total > 0 ? Math.round((ok / total) * 100) : 0; },

  fechaCorta(iso) {
    try {
      const d = new Date(iso);
      return d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit' }) + ' ' +
             d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    } catch (e) { return iso; }
  },

  mmss(seg) {
    seg = Math.max(0, Math.floor(seg));
    const m = Math.floor(seg / 60), s = seg % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  },

  esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  },

  /* Clave de las estadísticas por pregunta = banco de origen + nº.
     El pool reúne preguntas de TODOS los exámenes, así que la clave lleva el
     banco de origen: así el recuento es el mismo en el examen suelto y en el pool. */
  clave(p) {
    const b = (p && p._banco) || (this.banco ? this.banco.id : '');
    return b + '#' + p.n;
  },

  /* Pool global: TODAS las preguntas con respuesta oficial de TODOS los exámenes.
     Cada pregunta recuerda su banco de origen en _banco. */
  poolGlobal() {
    const out = [];
    (this.bancos || []).forEach((b) => {
      (b.preguntas || []).forEach((p) => {
        if (!p.correcta) return;
        if (!p._banco) p._banco = b.id;
        out.push(p);
      });
    });
    return out;
  },

  /* ================= navegación ================= */

  /* ---------- diálogo de confirmación propio ----------
     No se usa window.confirm(): en PWA instalada, o tras varios diálogos
     seguidos, el navegador lo bloquea y devuelve false siempre. Eso dejaba
     al usuario encerrado en un test sin poder salir ni cambiar de pestaña. */
  confirmar(texto, titulo, onOk, onCancel, okTexto, cancelTexto) {
    const m = document.getElementById('modal-confirmar');
    if (!m) { if (onOk) onOk(); return; }
    document.getElementById('conf-titulo').textContent = titulo || 'Confirmar';
    document.getElementById('conf-texto').textContent = texto || '';
    const bOk = document.getElementById('conf-ok');
    const bNo = document.getElementById('conf-cancel');
    bOk.textContent = okTexto || 'Aceptar';
    bNo.textContent = cancelTexto || 'Cancelar';

    const cerrar = () => {
      m.classList.add('hidden');
      bOk.onclick = null;
      bNo.onclick = null;
    };
    bOk.onclick = () => { cerrar(); if (onOk) onOk(); };
    bNo.onclick = () => { cerrar(); if (onCancel) onCancel(); };
    m.classList.remove('hidden');
    bOk.focus();
  },

  mostrarTab(id) {
    // Si hay un test en curso y se va a otra pestaña, preguntar antes.
    if (this.sesion && id !== 'tab-test') {
      this.confirmarSalidaTest(id);
      return;
    }
    this._mostrarTab(id);
  },

  /* Pregunta al salir de un test en curso y navega si acepta. */
  confirmarSalidaTest(destino) {
    const s = this.sesion;
    if (!s) { this._mostrarTab(destino); return; }
    const hechas = Object.keys(s.respuestas || {}).length;
    const total = (s.preguntas || []).length;
    this.confirmar(
      'Tienes un test a medias (' + hechas + '/' + total + ' respondidas). ' +
      'Puedes guardarlo para continuar cuando quieras.',
      'Salir del test',
      () => { this.pausarSesion(); this._mostrarTab(destino); },
      null,
      'Guardar y salir',
      'Seguir en el test'
    );
  },

  _mostrarTab(id) {
    this.$$('.tab-content').forEach((s) => s.classList.add('hidden'));
    const sec = document.getElementById(id);
    if (sec) sec.classList.remove('hidden');
    this.$$('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === id));
    this.cerrarMenu();
    if (id === 'tab-memoria') this.pintarMemoria();
    if (id === 'tab-gestion') this.pintarGestion();
    if (id === 'tab-sugerencias') this.pintarSugerencias();
    if (id === 'tab-resultados') this.pintarListaTests();
    if (id === 'tab-test') {
      // La pestaña Test abre SIEMPRE la portada, para elegir como hacerlo.
      // Solo se va directo al runner cuando lo pide una accion concreta
      // (continuar un test pausado, repasar MemorIA...).
      if (this._irRunner && this.sesion) {
        this._irRunner = false;
        this.vistaTest('runner');
      } else {
        this._irRunner = false;
        this.vistaTest('portada');
      }
    }
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  },

  /* Guarda la sesion en curso en la lista de "a medias". */
  pausarSesion() {
    const s = this.sesion;
    if (!s) return;
    /* Congela el reloj: el tiempo que queda viaja con la sesion guardada. */
    if (s.minutos > 0 && this._cronoFin > 0) {
      s._restanteMs = Math.max(0, this._cronoFin - Date.now());
    } else if (!s.minutos && s.inicio) {
      s._transcurridoMs = Math.max(0, Date.now() - s.inicio);
    }
    s._pausada = true;
    s._guardada = new Date().toISOString();
    s._id = s._id || ('ses-' + Date.now());
    const lista = this.dget('pausadas', []) || [];
    const i = lista.findIndex((x) => x._id === s._id);
    if (i >= 0) lista[i] = s; else lista.push(s);
    this.dset('pausadas', lista);
    this.ddel('sesion');
    clearInterval(this._timer);
    this.sesion = null;
    this.toast('Test guardado. Lo tienes en Resultados.');
  },

  txtRestante(s) {
    if (!s || s._restanteMs == null) return '';
    return ' · te quedaban ' + this.mmss(Math.max(0, Math.round(s._restanteMs / 1000)));
  },

  pausarYsalir() {
    if (!this.sesion) return;
    this.pausarSesion();
    this._mostrarTab('tab-inicio');
    this.pintarInicio();
  },

  continuarPausada(id) {
    const lista = this.dget('pausadas', []) || [];
    const i = lista.findIndex((x) => x._id === id);
    if (i < 0) { this.toast('Ese test ya no existe'); return; }
    const s = lista.splice(i, 1)[0];
    this.dset('pausadas', lista);
    delete s._pausada;
    delete s._guardada;
    this.sesion = s;
    this.guardarSesion();
    this._irRunner = true;
    this.arrancarCrono();
    this.pintarPregunta();
    this.mostrarTab('tab-test');
  },

  descartarPausada(id) {
    this.confirmar('¿Descartar ese test a medias? No contará en tus estadísticas.', 'Descartar test',
      () => {
        const lista = (this.dget('pausadas', []) || []).filter((x) => x._id !== id);
        this.dset('pausadas', lista);
        this.pintarListaTests();
        this.pintarInicio();
        this.toast('Test descartado');
      },
      null, 'Descartar', 'Cancelar');
  },

  /* ================= inicio ================= */

  pintarInicio() {
    try {
      const c = this.cuentaFuentes();
      const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
      set('chip-total', c.conRespuesta);
      set('chip-ofi', c.oficial);
      set('chip-pre', c.preparador);

      // --- continuar el test a medias mas reciente ---
      const cont = document.getElementById('inicio-continuar');
      if (cont) {
        const pausadas = (this.dget('pausadas', []) || []).slice()
          .sort((a, b) => String(b._guardada || '').localeCompare(String(a._guardada || '')));
        if (!pausadas.length) {
          cont.innerHTML = '<div class="card"><div class="card-meta">No tienes ningún test a medias. Empieza uno desde la pestaña Test.</div></div>';
        } else {
          const s = pausadas[0];
          const hechas = Object.keys(s.respuestas || {}).length;
          const total = (s.preguntas || []).length;
          const pct = total ? Math.round(hechas / total * 100) : 0;
          cont.innerHTML = '<div class="test-item abierto">' +
            '<div class="test-item-cab"><span class="test-badge abierto">A medias</span>' +
            '<span class="test-item-fecha">' + this.fechaCorta(s._guardada) + '</span></div>' +
            '<div class="test-item-t">' + this.esc(s.titulo || 'Test') + '</div>' +
            '<div class="test-item-m">' + hechas + ' de ' + total + ' respondidas · ' + pct + '%' +
              this.txtRestante(s) + '</div>' +
            '<div class="progress" style="margin:8px 0"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
            '<div class="test-nav" style="margin-top:6px">' +
              '<button class="btn-pri" type="button" data-inicio-continuar="' + this.esc(s._id) + '">Continuar</button>' +
            '</div></div>';
          const b = cont.querySelector('[data-inicio-continuar]');
          if (b) b.addEventListener('click', () => this.continuarPausada(s._id));
        }
      }

      // --- repaso de falladas ---
      const nFall = this.fallosDeBanco().length;
      const tit = document.getElementById('inicio-falladas-tit');
      if (tit) tit.innerHTML = nFall
        ? 'Tienes <b>' + nFall + '</b> preguntas falladas pendientes.'
        : 'No tienes fallos pendientes.';
      const inpF = document.getElementById('inicio-n-falladas');
      if (inpF) {
        inpF.max = Math.max(1, nFall || 1);
        const v = parseInt(inpF.value, 10) || 25;
        inpF.value = Math.min(v, Math.max(1, nFall || 1));
      }

      // --- MemorIA ---
      const pend = this.pendientesHoy().length;
      const mt = document.getElementById('inicio-memoria-tit');
      if (mt) mt.innerHTML = pend
        ? '<b>' + pend + '</b> preguntas para repasar hoy.'
        : 'Nada pendiente hoy en MemorIA.';
      const mm = document.getElementById('inicio-memoria-meta');
      if (mm) {
        const mem = this.cargarMemoria();
        const total = Object.keys(mem).length;
        const dom = Object.keys(mem).map((k) => mem[k]).filter((m) => m.dominada).length;
        mm.textContent = total + ' en total · ' + dom + ' dominadas.';
      }
      const bm = document.getElementById('inicio-empezar-memoria');
      if (bm) bm.disabled = !pend;

      this.pintarResumenInicio();
    } catch (e) {
      console.error('pintarInicio', e);
    }
  },

  fallosDeBanco() {
    const marcados = new Set(this.fallos || []);
    return this.poolGlobal().filter((p) => marcados.has(this.clave(p)));
  },

  pintarResumenInicio() {
    const el = document.getElementById('resumen-inicio');
    if (!el) return;
    let ok = 0, mal = 0, vistas = 0;
    Object.keys(this.porPregunta).forEach((k) => {
      const st = this.porPregunta[k] || {};
      ok += st.ok || 0;
      mal += st.mal || 0;
      if ((st.ok || 0) + (st.mal || 0) > 0) vistas++;
    });
    const total = ok + mal;
    const pctGlobal = total > 0 ? Math.round((ok / total) * 100) : 0;
    const sesiones = this.historial.length;

    el.innerHTML =
      this.mini(this.poolGlobal().length, 'Preguntas en el pool') +
      this.mini(vistas, 'Preguntas ya vistas') +
      this.mini(pctGlobal + '%', 'Acierto acumulado', total === 0 ? '' : (pctGlobal >= 50 ? 'ok' : 'mal')) +
      this.mini(sesiones, 'Tests hechos');
  },

  mini(valor, etiqueta, clase) {
    return '<div class="mini"><div class="mini-v ' + (clase || '') + '">' + this.esc(valor) +
           '</div><div class="mini-l">' + this.esc(etiqueta) + '</div></div>';
  },

  /* ================= ajustes ================= */

  leerAjustesUI() {
    const sc = document.getElementById('set-cuenta');
    if (sc) sc.value = this.cuenta || 'senor';
    document.getElementById('set-test-n').value = this.ajustes.testN;
    document.getElementById('set-sim-n').value = this.ajustes.simN;
    document.getElementById('set-sim-min').value = this.ajustes.simMin;
    document.getElementById('set-penal').value = this.ajustes.penal;
    document.getElementById('set-correccion-inmediata').checked = !!this.ajustes.correccionInmediata;
    document.getElementById('set-barajar').checked = !!this.ajustes.barajar;
    document.getElementById('set-oscuro').checked = !!this.ajustes.oscuro;
    const sl = document.getElementById('set-letra');
    if (sl) sl.value = this.ajustes.letra || 'normal';
  },

  aplicarTema() {
    document.body.classList.toggle('dark', !!this.ajustes.oscuro);
    this.aplicarLetra();
    this.pintarCuenta();
  },

  aplicarLetra() {
    const l = this.ajustes.letra || 'normal';
    document.body.classList.toggle('fuente-grande', l === 'grande');
    document.body.classList.toggle('fuente-muygrande', l === 'muygrande');
  },

  pintarCuenta() {
    const b = document.getElementById('btn-cuenta');
    if (b) b.textContent = this.nombreCuenta();
  },

  guardarAjustesDesdeUI() {
    this.ajustes = {
      testN: Math.max(5, parseInt(document.getElementById('set-test-n').value, 10) || AJUSTES_DEF.testN),
      simN: Math.max(10, parseInt(document.getElementById('set-sim-n').value, 10) || AJUSTES_DEF.simN),
      simMin: Math.max(0, parseInt(document.getElementById('set-sim-min').value, 10) || 0),
      penal: Math.max(0, Math.min(1, parseFloat(document.getElementById('set-penal').value) || 0)),
      correccionInmediata: document.getElementById('set-correccion-inmediata').checked,
      barajar: document.getElementById('set-barajar').checked,
      oscuro: document.getElementById('set-oscuro').checked,
      trampas: !!this.ajustes.trampas,
      letra: (document.getElementById('set-letra') || {}).value || 'normal'
    };
    this.dset('ajustes', this.ajustes);
    this.aplicarTema();
    this.pintarInicio();
  },

  abrirAjustes() {
    this.leerAjustesUI();
    const v = document.getElementById('app-version');
    if (v) v.textContent = APP_VERSION;
    document.getElementById('modal-ajustes').classList.remove('hidden');
  },

  /* Borra la cache y recarga: la via para salir de un service worker viejo. */
  async actualizarApp() {
    try {
      this.toast('Buscando actualización…');
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const r of regs) {
          try { await r.update(); } catch (e) {}
        }
      }
      if (window.caches) {
        const claves = await caches.keys();
        await Promise.all(claves.map((k) => caches.delete(k)));
      }
      setTimeout(() => location.reload(), 700);
    } catch (e) {
      console.error('actualizarApp', e);
      location.reload();
    }
  },
  cerrarAjustes() { document.getElementById('modal-ajustes').classList.add('hidden'); this.guardarAjustesDesdeUI(); },

  /* ================= sesión ================= */

  fuenteDe(p) { return (p && p.fuente === 'preparador') ? 'preparador' : 'oficial'; },

  cuentaFuentes() {
    const c = { oficial: 0, preparador: 0, conRespuesta: 0 };
    this.poolGlobal().forEach((p) => {
      if (!p.correcta) return;
      c[this.fuenteDe(p)]++;
      c.conRespuesta++;
    });
    return c;
  },

  setFiltroFuente(f) {
    this.filtroFuente = f || 'todas';
    this.dset('filtroFuente', this.filtroFuente);
    this.pintarChipsFuente();
    this.pintarInicio();
    this.pintarStats();
    this.toast(this.filtroFuente === 'todas' ? 'Tests sobre todo el banco'
      : (this.filtroFuente === 'oficial' ? 'Solo preguntas oficiales' : 'Solo material de Daniel Dorta'));
  },

  pintarChipsFuente() {
    const c = this.cuentaFuentes();
    const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
    set('n-ofi', c.oficial);
    set('n-pre', c.preparador);
    set('chip-total', c.conRespuesta);
    set('chip-ofi', c.oficial);
    set('chip-pre', c.preparador);
    this.$$('.fchip[data-fuente]').forEach((x) => x.classList.toggle('on', x.dataset.fuente === this.filtroFuente));
  },

  setModo(correccion) {
    this.ajustes.correccionInmediata = (correccion === 'estudio');
    this.dset('ajustes', this.ajustes);
    this.pintarSegModo();
    this.leerAjustesUI();
    if (this.sesion) {
      this.sesion.correccionInmediata = this.ajustes.correccionInmediata;
      if (this.sesion.correccionInmediata) {
        Object.keys(this.sesion.respuestas).forEach((i) => { this.sesion.corregidas[i] = true; });
      } else {
        this.sesion.corregidas = {};
      }
      this.pintarPregunta();
    }
    if (!this.sesion && this._vistaTest) this.vistaTest(this._vistaTest);
    this.toast(this.ajustes.correccionInmediata
      ? 'Modo estudio: te corrijo al responder'
      : 'Modo examen: corriges todo al final');
  },

  pintarSegModo() {
    const est = !!this.ajustes.correccionInmediata;
    this.$$('[data-correccion]').forEach((b) => {
      b.classList.toggle('on', (b.dataset.correccion === 'estudio') === est);
    });
    const chip = document.getElementById('test-modo-chip');
    if (chip) {
      chip.textContent = est ? 'Estudio' : 'Examen';
      chip.className = 'modo-chip ' + (est ? 'estudio' : 'examen');
    }
  },

  /* ================= portada del test (dos opciones) ================= */

  vistaTest(v) {
    const map = { portada: 'test-portada', config: 'vista-config', completo: 'vista-completo', examen: 'vista-examen', runner: 'test-runner' };
    if (!map[v]) v = 'portada';
    Object.keys(map).forEach((k) => {
      const el = document.getElementById(map[k]);
      if (el) el.classList.toggle('hidden', k !== v);
    });
    this._vistaTest = v;
    if (v === 'portada') this.pintarPortadaTest();
    else if (v === 'completo') this.pintarCompletos();
    else if (v === 'examen') this.pintarExamenCfg();
    else if (v === 'config') this.pintarConfig();
  },

  /* Exámenes completos, separados de los configurables. */
  /* Bloque de un banco entero: su campo o lo que diga el titulo. */
  bloqueBanco(b) {
    if (!b) return 'test';
    if (b.bloque) return b.bloque;
    const t = ((b.examen || '') + ' ' + (b.titulo || '')).toLowerCase();
    if (/caso|supuesto|pr[aá]ctico/.test(t)) return 'caso';
    if (/word|excel|inform[aá]tica|ofim[aá]tica/.test(t)) return 'informatica';
    return 'test';
  },

  pintarCompletos() {
    const el = document.getElementById('comp-lista');
    if (!el) return;
    const fuente = this._compFuente || 'oficial';
    this.$$('#comp-fuente [data-comp-fuente]').forEach((b) =>
      b.classList.toggle('on', b.dataset.compFuente === fuente));

    const bloque = this._compBloque || 'todos';
    this.$$('#comp-bloque [data-comp-bloque]').forEach((b) =>
      b.classList.toggle('on', b.dataset.compBloque === bloque));

    const exs = this.examenes().filter((x) => {
      const b = (this.bancos || []).find((bb) => bb.id === x.banco);
      const f = (b && b.fuente) ? b.fuente : 'oficial';
      if (f !== fuente) return false;
      if (bloque !== 'todos' && this.bloqueBanco(b) !== bloque) return false;
      return true;
    });

    if (!exs.length) {
      el.innerHTML = '<div class="mem-vacio">' +
        (bloque !== 'todos' ? 'No hay exámenes de ese bloque.' : 'No hay exámenes de esa fuente todavía.') +
        (bloque === 'todos' && fuente === 'preparador'
          ? '<br>Importa un PDF desde Ajustes para añadir los de Daniel Dorta.' : '') +
        '</div>';
      return;
    }

    el.innerHTML = exs.map((x) => {
      const h = this.hechoDe(x.id);
      return '<button class="of-item" type="button" data-completo="' + this.esc(x.id) + '">' +
        '<span class="of-item-tx">' +
          '<span class="of-item-t">' + this.esc(x.titulo) + '</span>' +
          '<span class="of-item-s">' + this.esc(x.convocatoria || '') + '</span>' +
          '<span class="of-item-m">' + x.n + ' preguntas' + (x.etiqueta ? ' · ' + this.esc(x.etiqueta) : '') + '</span>' +
        '</span>' +
        (h ? '<span class="of-item-est hecho">Hecho x' + h.veces + ' · mejor ' + Number(h.mejor || 0).toFixed(2) + '</span>'
           : '<span class="of-item-est">Sin hacer</span>') +
        '</button>';
    }).join('');

    el.querySelectorAll('[data-completo]').forEach((b) =>
      b.addEventListener('click', () => this.abrirCompleto(b.dataset.completo)));
  },

  abrirCompleto(id) {
    const ex = this.examenes().find((x) => x.id === id);
    if (!ex) return;
    this.exCfg = { id, min: 0 };
    this.vistaTest('examen');
  },

  pintarPortadaTest() {
    const exs = this.examenes();
    const d = document.getElementById('desc-oficiales');
    if (d) d.textContent = exs.length + (exs.length === 1 ? ' examen disponible' : ' exámenes disponibles');
    const f = document.getElementById('desc-fallos2');
    if (f) f.textContent = this.fallosDeBanco().length + ' pendientes';

    /* Test a medias a la vista, sin bajar a Inicio ni a Resultados. */
    const av = document.getElementById('portada-pausada');
    if (av) {
      const pausadas = (this.dget('pausadas', []) || []).slice()
        .sort((a, b) => String(b._guardada || '').localeCompare(String(a._guardada || '')));
      if (!pausadas.length) {
        av.innerHTML = '';
        av.classList.add('hidden');
      } else {
        const s = pausadas[0];
        const hechas = Object.keys(s.respuestas || {}).length;
        const total = (s.preguntas || []).length;
        av.classList.remove('hidden');
        av.innerHTML = '<div class="test-item abierto">' +
          '<div class="test-item-cab"><span class="test-badge abierto">A medias</span>' +
          '<span class="test-item-fecha">' + this.fechaCorta(s._guardada) + '</span></div>' +
          '<div class="test-item-t">' + this.esc(s.titulo || 'Test') + '</div>' +
          '<div class="test-item-m">' + hechas + ' de ' + total + ' respondidas' +
            this.txtRestante(s) + '</div>' +
          '<div class="test-nav" style="margin-top:6px">' +
            '<button class="btn-pri" type="button" id="portada-continuar">Continuar</button>' +
          '</div></div>';
        const b = document.getElementById('portada-continuar');
        if (b) b.addEventListener('click', () => this.continuarPausada(s._id));
      }
    }
  },

  /* ================= exámenes oficiales ================= */

  examenes() {
    const meta = window.EXAMENES_META || {};
    return (this.bancos || []).map((b) => {
      const m = meta[b.id] || {};
      const n = (b.preguntas || []).filter((p) => p.correcta).length;
      const fecha = b.fecha || '';
      return {
        id: b.id,
        banco: b.id,
        titulo: b.titulo || b.id,
        convocatoria: b.convocatoria || '',
        examen: b.examen || '',
        fecha,
        anio: m.anio || (fecha ? parseInt(fecha.slice(0, 4), 10) : 0),
        etiqueta: m.etiqueta || fecha,
        nota: m.nota || '',
        minutos: (m.minutos === undefined ? null : m.minutos),
        n
      };
    }).sort((a, b) => (b.anio - a.anio) || String(a.titulo).localeCompare(String(b.titulo)));
  },

  hechoDe(id) { return this.examenesHechos[id] || null; },

  setFiltroOficiales(f) {
    this.ofFiltro = f || 'todos';
    this.pintarOficiales();
  },

  pintarOficiales() {
    const el = document.getElementById('of-lista');
    if (!el) return;
    const exs = this.examenes();
    const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
    set('of-hechos', exs.filter((x) => this.hechoDe(x.id)).length);
    set('of-total', exs.length);
    set('of-total-lbl', exs.length === 1 ? 'examen' : 'exámenes');

    const filtro = this.ofFiltro || 'todos';
    this.$$('[data-of-filtro]').forEach((b) => b.classList.toggle('on', b.dataset.ofFiltro === filtro));

    const vis = exs.filter((x) => filtro === 'todos' ? true : (filtro === 'hechos' ? !!this.hechoDe(x.id) : !this.hechoDe(x.id)));
    if (!vis.length) {
      el.innerHTML = '<div class="vacio">No hay exámenes que mostrar' +
        (filtro === 'hechos' ? ' (todavía no has hecho ninguno)' : '') + '.</div>';
      return;
    }

    const grupos = {};
    vis.forEach((x) => { (grupos[x.anio] = grupos[x.anio] || []).push(x); });
    let html = '';
    Object.keys(grupos).sort((a, b) => b - a).forEach((anio) => {
      const lista = grupos[anio];
      html += '<div class="of-anio"><div class="of-anio-cab"><b>' + this.esc(anio) + '</b><span>' +
        lista.length + ' examen' + (lista.length === 1 ? '' : 'es') + '</span></div>';
      html += lista.map((x) => {
        const h = this.hechoDe(x.id);
        return '<button class="of-item" type="button" data-examen="' + this.esc(x.id) + '">' +
          '<span class="of-item-tx">' +
            '<span class="of-item-t">' + this.esc(x.titulo) + '</span>' +
            '<span class="of-item-s">' + this.esc(x.convocatoria || '') + '</span>' +
            '<span class="of-item-m">' + x.n + ' preguntas' + (x.etiqueta ? ' · ' + this.esc(x.etiqueta) : '') + '</span>' +
          '</span>' +
          (h ? '<span class="of-item-est hecho">Hecho' + (h.veces > 1 ? ' x' + h.veces : '') + ' · mejor ' + (h.mejor || 0).toFixed(2) + '</span>'
             : '<span class="of-item-est">Sin hacer</span>') +
          '</button>';
      }).join('');
      html += '</div>';
    });
    el.innerHTML = html;
    el.querySelectorAll('[data-examen]').forEach((b) => {
      b.addEventListener('click', () => this.abrirExamen(b.dataset.examen));
    });
  },

  abrirExamen(id) {
    const ex = this.examenes().find((x) => x.id === id);
    if (!ex) return;
    this.exCfg = {
      id: id,
      min: (this.cfg && this.cfg.min) || 0,
      penal: (this.cfg && this.cfg.penal != null) ? this.cfg.penal : (this.ajustes.penal || 0)
    };
    this.vistaTest('examen');
  },

  pintarExamenCfg() {
    const ex = this.examenes().find((x) => x.id === ((this.exCfg || {}).id));
    if (!ex) { this.vistaTest('oficiales'); return; }
    document.getElementById('ex-titulo').textContent = ex.titulo;
    document.getElementById('ex-meta').innerHTML =
      this.esc(ex.convocatoria) + '<br>' + this.esc(ex.examen) +
      ' · <strong>' + ex.n + ' preguntas</strong>' +
      (ex.nota ? '<br>' + this.esc(ex.nota) : '') +
      (ex.minutos ? '<br>Tiempo oficial: <strong>' + ex.minutos + ' min</strong>'
                  : '<br>Tiempo oficial: <em>no confirmado en las bases</em> — elige tu');

    if ((this.exCfg || {}).penal == null) {
      this.exCfg.penal = (this.cfg && this.cfg.penal != null)
        ? this.cfg.penal : (this.ajustes.penal || 0);
    }
    this.pintarChipsPenal('ex-penal', this.exCfg.penal);

    const est = !!this.ajustes.correccionInmediata;
    const min = est ? 0 : ((this.exCfg && this.exCfg.min) || 0);
    const cont = document.getElementById('ex-tiempos');
    if (cont) cont.classList.toggle('bloqueado', est);
    this.$$('#ex-tiempos .chip-mini').forEach((b) => {
      b.classList.toggle('on', (parseInt(b.dataset.exMin, 10) || 0) === min);
      b.disabled = est;
    });
    const nota = document.getElementById('ex-tiempo-nota');
    if (nota) nota.textContent = est
      ? 'En modo estudio no hay tiempo: es obligatorio ir sin límite.'
      : 'Cuando se acabe el tiempo, el examen se entrega solo.';

    document.getElementById('ex-resumen').innerHTML =
      '<b>' + ex.n + '</b> preguntas · ' +
      (est ? 'modo estudio, <strong>sin tiempo</strong>' : (min > 0 ? '<strong>' + min + ' min</strong>' : 'sin límite')) +
      ' · ' + this.txtPenal(this.exCfg.penal);
  },

  txtPenal(valor) {
    const p = (valor == null) ? (this.ajustes.penal || 0) : valor;
    if (!p) return 'sin penalización';
    const r = Math.round(1 / p);
    return r <= 1 ? '1 fallo resta 1 acierto' : r + ' fallos restan 1 acierto';
  },

  pintarChipsPenal(id, valor) {
    const v = valor || 0;
    this.$$('#' + id + ' [data-penal]').forEach((b) => {
      b.classList.toggle('on', Math.abs(parseFloat(b.dataset.penal) - v) < 0.002);
    });
  },

  empezarExamen() {
    const ex = this.examenes().find((x) => x.id === ((this.exCfg || {}).id));
    if (!ex) return;
    this.empezar('oficial', {
      examenId: ex.id,
      min: (this.exCfg || {}).min || 0,
      penal: (this.exCfg || {}).penal
    });
  },

  /* ================= configurador de test ================= */

  /* Bloque de una pregunta: campo explicito, ejercicio declarado o examen.
     En Tramitación: test (1er ejercicio), caso práctico (2º) e informática (3º).
     El campo `ejercicio` del banco es la fuente fiable (1/2/3). */
  bloqueDe(p) {
    if (!p) return 'test';
    if (p.bloque) return p.bloque;

    const b = (this.bancos || []).find((x) => x.id === p._banco);
    const t = ((b ? (b.examen || '') + ' ' + (b.titulo || '') : '')).toLowerCase();
    const tres = /tres ejercicios/.test(t);

    // Examen de un unico ejercicio con nombre inequivoco
    if (!tres && /word|excel|inform[aá]tica|ofim[aá]tica|tercer ejercicio/.test(t)) return 'informatica';

    const ej = parseInt(p.ejercicio, 10);
    if (ej === 2) return 'caso';
    if (ej === 3) return 'informatica';
    if (ej === 1) return 'test';

    return 'test';
  },

  /* Normaliza las etiquetas de base legal (hay 272 distintas y muy sucias). */
  normalizarLey(base) {
    let b = String(base || '').toLowerCase().trim();
    if (!b) return '';
    // Si empieza por "art. X", quedarse con lo que viene detras
    const art = b.match(/^art\.?\s*[\d.]+\s*(?:de\s+la\s+|de\s+)?(.+)$/);
    if (art && art[1] && art[1].length > 3) b = art[1];

    const reglas = [
      [/enjuiciamiento civil|ley\s*1\s*\/\s*2000|\blec\b/, 'LEC (Ley 1/2000)'],
      [/enjuiciamiento criminal|\blecrim\b/, 'LECrim'],
      [/poder judicial|\blopj\b/, 'LOPJ (LO 6/1985)'],
      [/constituci[oó]n/, 'Constitución Española'],
      [/contencioso[- ]administrativo|ley\s*29\s*\/\s*1998|\bljca\b/, 'LJCA (Ley 29/1998)'],
      [/jurisdicci[oó]n social|ley\s*36\s*\/\s*2011|\blrjs\b/, 'LRJS (Ley 36/2011)'],
      [/registro civil|ley\s*20\s*\/\s*2011/, 'Ley del Registro Civil (20/2011)'],
      [/protecci[oó]n de datos|lo\s*3\s*\/\s*2018|lo\s*15\s*\/\s*1999/, 'Protección de Datos'],
      [/procedimiento administrativo com[uú]n|ley\s*39\s*\/\s*2015|\blpac\b/, 'LPAC (Ley 39/2015)'],
      [/r[eé]gimen jur[ií]dico del sector p[uú]blico|ley\s*40\s*\/\s*2015|\blrjsp\b/, 'LRJSP (Ley 40/2015)'],
      [/contratos del sector p[uú]blico|ley\s*9\s*\/\s*2017|\blcsp\b/, 'LCSP (Ley 9/2017)'],
      [/estatuto de los trabajadores|rdleg\s*2\s*\/\s*2015/, 'Estatuto de los Trabajadores'],
      [/estatuto b[aá]sico del empleado p[uú]blico|rdleg\s*5\s*\/\s*2015|\bebep\b/, 'EBEP (RDL 5/2015)'],
      [/violencia de g[eé]nero|lo\s*1\s*\/\s*2004/, 'LO Violencia de Género'],
      [/igualdad|lo\s*3\s*\/\s*2007/, 'LO Igualdad (3/2007)'],
      [/extranjer[ií]a|lo\s*4\s*\/\s*2000/, 'LO Extranjería (4/2000)'],
      [/c[oó]digo civil/, 'Código Civil'],
      [/c[oó]digo penal/, 'Código Penal'],
      [/c[oó]digo de comercio/, 'Código de Comercio'],
      [/concursal|ley\s*22\s*\/\s*2003|trlc/, 'Ley Concursal'],
      [/jurisdicci[oó]n voluntaria|ley\s*15\s*\/\s*2015/, 'Ley 15/2015 (Jurisdicción Voluntaria)'],
      [/asistencia jur[ií]dica gratuita|ley\s*1\s*\/\s*1996/, 'Ley 1/1996 (Justicia Gratuita)'],
      [/demarcaci[oó]n y planta|ley\s*38\s*\/\s*1988/, 'Ley 38/1988 (Demarcación y Planta)'],
      [/tribunal constitucional|lo\s*2\s*\/\s*1979/, 'LOTC (LO 2/1979)'],
      [/transparencia|ley\s*19\s*\/\s*2013/, 'Ley de Transparencia (19/2013)'],
      [/contrato de trabajo|rdleg\s*2\s*\/\s*2015/, 'Estatuto de los Trabajadores']
    ];
    for (let i = 0; i < reglas.length; i++) {
      if (reglas[i][0].test(b)) return reglas[i][1];
    }

    const m = b.match(/(?:ley org[aá]nica|lo|ley)\s*(\d+)\s*\/\s*(\d{4})/);
    if (m) return 'Ley ' + m[1] + '/' + m[2];

    return 'Otras';
  },

  leyDe(p) {
    if (p && p.ley) return p.ley;
    return this.normalizarLey(p && p.base);
  },

  leyesDisponibles() {
    const cuenta = {};
    this.poolGlobal().forEach((p) => {
      const l = this.leyDe(p);
      if (!l) return;
      cuenta[l] = (cuenta[l] || 0) + 1;
    });
    return Object.keys(cuenta)
      .map((ley) => ({ ley: ley, n: cuenta[ley] }))
      .sort((a, b) => b.n - a.n);
  },

  /* Pool global filtrado por fuente, bloques, ley y examen concreto. */
  poolFiltrado() {
    const c = this.cfg || {};
    let lista = this.poolGlobal();
    const fuente = c.fuente || 'todas';
    const bloques = Array.isArray(c.bloques) ? c.bloques : ['test', 'caso', 'informatica'];
    const examen = c.examen || 'todos';
    const ley = c.ley || 'todas';

    if (fuente !== 'todas') lista = lista.filter((p) => this.fuenteDe(p) === fuente);
    if (bloques.length < 3) lista = lista.filter((p) => bloques.indexOf(this.bloqueDe(p)) !== -1);
    if (examen !== 'todos') lista = lista.filter((p) => (p._banco || '') === examen);
    if (ley !== 'todas') lista = lista.filter((p) => this.leyDe(p) === ley);
    return lista;
  },

  listaConjunto(tipo) {
    const disp = this.poolFiltrado();
    if (tipo === 'sin-hacer' || tipo === 'sin-contestar') {
      return disp.filter((p) => {
        const s = this.porPregunta[this.clave(p)];
        return !s || ((s.ok || 0) + (s.mal || 0)) === 0;
      });
    }
    if (tipo === 'falladas') return disp.filter((p) => this.fallos.includes(this.clave(p)));
    if (tipo === 'muy-falladas') {
      return disp.filter((p) => {
        const s = this.porPregunta[this.clave(p)];
        return !!s && (s.mal || 0) > UMBRAL_MUY_FALLADAS;
      });
    }
    return disp;
  },

  contarConjunto(tipo) { return this.listaConjunto(tipo).length; },

  muyFalladasDeBanco() {
    return this.poolGlobal().filter((p) => {
      const st = this.porPregunta[this.clave(p)];
      return !!st && (st.mal || 0) > UMBRAL_MUY_FALLADAS;
    }).length;
  },

  setCfg(k, v) {
    this.cfg[k] = v;
    this.dset('cfg', this.cfg);
    this.pintarConfig();
  },

  pintarConfig() {
    if (!this.cfg) this.cfg = Object.assign({ n: 25, min: 0 }, this.dget('cfg', {}) || {});
    this.cfg.fuente = this.cfg.fuente || 'todas';
    if (!Array.isArray(this.cfg.bloques) || !this.cfg.bloques.length) {
      this.cfg.bloques = ['test', 'caso', 'informatica'];
    }
    this.cfg.tipo = this.cfg.tipo || 'todas';
    this.cfg.examen = this.cfg.examen || 'todos';
    this.cfg.ley = this.cfg.ley || 'todas';
    if (this.cfg.penal == null) this.cfg.penal = this.ajustes.penal || 0;
    this.pintarChipsPenal('cfg-penal', this.cfg.penal);

    const est = !!this.ajustes.correccionInmediata;
    const max = this.contarConjunto(this.cfg.tipo) || 0;

    // Selector de examen concreto
    const selEx = document.getElementById('cfg-examen');
    if (selEx) {
      const opts = ['<option value="todos">Todo el banco (todos los exámenes)</option>']
        .concat((this.bancos || []).map((b) =>
          '<option value="' + this.esc(b.id) + '">' + this.esc(b.titulo || b.id) + '</option>'));
      selEx.innerHTML = opts.join('');
      selEx.value = this.cfg.examen;
    }

    const inp = document.getElementById('cfg-n');
    if (inp) {
      inp.max = Math.max(1, max);
      inp.value = Math.min(this.cfg.n || 1, Math.max(1, max));
    }
    const not = document.getElementById('cfg-n-nota');
    if (not) not.textContent = max
      ? 'Hay ' + max + ' preguntas con estos filtros.'
      : 'No hay preguntas con estos filtros.';

    const min = est ? 0 : (this.cfg.min || 0);
    const cont = document.getElementById('cfg-tiempos');
    if (cont) cont.classList.toggle('bloqueado', est);
    this.$$('#cfg-tiempos .chip-mini').forEach((b) => {
      b.classList.toggle('on', (parseInt(b.dataset.cfgMin, 10) || 0) === min);
      b.disabled = est;
    });
    const nt = document.getElementById('cfg-tiempo-nota');
    if (nt) nt.textContent = est
      ? 'En modo estudio no hay tiempo: es obligatorio ir sin límite.'
      : 'Cuando se acabe el tiempo, el test se entrega solo.';

    this.$$('#cfg-fuente [data-fuente]').forEach((b) => b.classList.toggle('on', b.dataset.fuente === this.cfg.fuente));
    this.$$('#cfg-bloque [data-bloque]').forEach((b) =>
      b.classList.toggle('on', this.cfg.bloques.indexOf(b.dataset.bloque) !== -1));
    this.$$('#cfg-tipo [data-tipo]').forEach((b) => b.classList.toggle('on', b.dataset.tipo === this.cfg.tipo));

    const bn = document.getElementById('cfg-bloque-nota');
    if (bn) bn.textContent = this.cfg.bloques.length === 3
      ? 'Marcados los tres: entran preguntas de cualquier bloque.'
      : 'Entran solo: ' + this.txtBloque() + '.';

    const selLey = document.getElementById('cfg-ley');
    if (selLey) {
      const leyes = this.leyesDisponibles();
      const opts = ['<option value="todas">Todas las leyes</option>']
        .concat(leyes.map((x) => '<option value="' + this.esc(x.ley) + '">' +
          this.esc(x.ley) + ' (' + x.n + ')</option>'));
      selLey.innerHTML = opts.join('');
      selLey.value = this.cfg.ley;
    }

    const nEf = max ? Math.max(1, Math.min(this.cfg.n || max, max)) : 0;
    const res = document.getElementById('cfg-resumen');
    if (res) {
      res.innerHTML = nEf
        ? '<b>' + nEf + '</b> pregunta' + (nEf === 1 ? '' : 's') + ' · ' +
          (est ? 'estudio, <strong>sin tiempo</strong>' : (min > 0 ? '<strong>' + min + ' min</strong>' : 'sin límite')) +
          ' · ' + this.txtFuente() + ' · ' + this.txtBloque() + ' · ' + this.txtTipo() +
          (this.cfg.ley && this.cfg.ley !== 'todas' ? ' · ' + this.txtLey() : '') +
          ' · ' + this.txtPenal(this.cfg.penal)
        : 'No hay preguntas disponibles con esa combinación.';
    }
    const go = document.getElementById('cfg-empezar');
    if (go) go.disabled = !nEf;
  },

  txtFuente() {
    return { todas: 'todas las fuentes', oficial: 'oficiales', preparador: 'Daniel Dorta' }[this.cfg.fuente] || '';
  },

  txtBloque() {
    const nombres = { test: 'test', caso: 'caso práctico', informatica: 'informática' };
    const b = Array.isArray(this.cfg.bloques) ? this.cfg.bloques : [];
    if (b.length === 3) return 'todos los bloques';
    return b.map((x) => nombres[x] || x).join(' + ');
  },

  txtLey() {
    return (this.cfg.ley && this.cfg.ley !== 'todas') ? this.cfg.ley : 'todas las leyes';
  },

  txtTipo() {
    return { todas: 'todas', falladas: 'falladas', 'sin-hacer': 'no realizadas' }[this.cfg.tipo] || '';
  },

  empezarConfig() {
    this.empezar('config', { penal: (this.cfg || {}).penal });
  },

  /* ================= recuento por pregunta ================= */

  contarEnSesion(i, acierto, blanco) {
    const s = this.sesion;
    if (!s) return;
    const p = s.preguntas[i];
    if (!p) return;
    const k = this.clave(p);
    const st = this.porPregunta[k] = this.porPregunta[k] || { ok: 0, mal: 0, bl: 0 };
    if (blanco) {
      st.bl = (st.bl || 0) + 1;
    } else if (acierto) {
      st.ok = (st.ok || 0) + 1;
      this.fallos = this.fallos.filter((f) => f !== k);
    } else {
      st.mal = (st.mal || 0) + 1;
      if (!this.fallos.includes(k)) this.fallos.push(k);
      // Al tercer fallo acumulado la pregunta entra sola en MemorIA.
      if ((st.mal || 0) >= 3 && !this.enMemoria(k)) {
        this.memorizar(p, 'auto');
        this.toast('Entra en MemorIA: 3 fallos');
      }
    }
    s.contadas = s.contadas || {};
    s.contadas[i] = true;
    this.registrarActividad(1);
    this.dset('porPregunta', this.porPregunta);
    this.dset('fallos', this.fallos);
  },

  abrirMenu() {
    const s = document.getElementById('sidebar'), v = document.getElementById('velo');
    if (s) s.classList.add('abierto');
    if (v) v.classList.add('visible');
  },

  cerrarMenu() {
    const s = document.getElementById('sidebar'), v = document.getElementById('velo');
    if (s) s.classList.remove('abierto');
    if (v) v.classList.remove('visible');
  },

  preguntasDisponibles() {
    let lista = this.poolGlobal();
    if (this.filtroFuente && this.filtroFuente !== 'todas') {
      lista = lista.filter((p) => this.fuenteDe(p) === this.filtroFuente);
    }
    return lista;
  },

  pintarNav() {
    const nav = document.getElementById('question-nav');
    const s = this.sesion;
    if (!nav || !s) return;
    let okC = 0, malC = 0, blC = 0, html = '';
    s.preguntas.forEach((p, i) => {
      const r = s.respuestas[i];
      const corr = !!s.corregidas[i];
      let cls;
      if (!r) { blC++; cls = 'blanco'; }
      else if (corr) {
        if (r === p.correcta) { okC++; cls = 'correcta'; } else { malC++; cls = 'incorrecta'; }
      } else { cls = 'respondida'; }
      if (s.dudas && s.dudas[i]) cls += ' duda';
      if (i === s.idx) cls += ' actual';
      html += '<button type="button" class="question-btn ' + cls + '" data-ir="' + i + '">' + (i + 1) + '</button>';
    });
    nav.innerHTML = html;
    nav.querySelectorAll('[data-ir]').forEach((b) => {
      b.addEventListener('click', () => this.irA(parseInt(b.dataset.ir, 10)));
    });
    this.pintarAFB(okC, malC, blC, s.preguntas.length);
  },

  pintarAFB(ok, mal, blanco, total) {
    const w = (id, v) => { const e = document.getElementById(id); if (e) e.style.width = (total > 0 ? (v / total * 100) : 0) + '%'; };
    w('afb-ok', ok); w('afb-mal', mal); w('afb-bl', blanco);
    const t = document.getElementById('afb-txt');
    if (t) t.textContent = ok + ' aciertos · ' + mal + ' fallos · ' + blanco + ' en blanco';
  },

  empezar(modo, opts) {
    opts = opts || {};
    if (!this.banco) { this.toast('No hay banco cargado'); return; }
    const disp = this.preguntasDisponibles();
    if (!disp.length) { this.toast('No hay preguntas de esa fuente todavía'); return; }
    let lista = [];

    if (modo === 'fallos' || modo === 'fallos-sesion') {
      if (modo === 'fallos') {
        lista = this.fallosDeBanco();
      } else {
        lista = (this._ultimosFallos || []);
      }
      if (!lista.length) { this.toast('No hay fallos pendientes en este banco'); return; }
      lista = lista.slice();
    } else if (modo === 'rango') {
      const desde = parseInt(prompt('Primera pregunta (número del examen):', '1'), 10);
      const hasta = parseInt(prompt('Última pregunta:', String(disp.length)), 10);
      if (!desde || !hasta) return;
      lista = disp.filter((p) => p.n >= desde && p.n <= hasta);
      if (!lista.length) { this.toast('Ese rango no tiene preguntas'); return; }
    } else if (modo === 'oficial') {
      const ex = this.examenes().find((x) => x.id === (opts.examenId || (this.exCfg || {}).id));
      if (!ex) { this.toast('Ese examen no está cargado'); return; }
      const b = this.bancos.find((x) => x.id === ex.banco);
      if (!b) { this.toast('Falta el banco de ese examen'); return; }
      this.banco = b;
      this.filtroFuente = 'todas';
      this.pintarChipsFuente();
      lista = b.preguntas.filter((p) => p.correcta).slice();
      this.exTitulo = ex.titulo;
      this.exId = ex.id;
      if (!lista.length) { this.toast('Ese examen no tiene preguntas con respuesta oficial'); return; }
    } else if (modo === 'config') {
      const base = this.listaConjunto(this.cfg.tipo);
      if (!base.length) {
        this.toast(this.cfg.tipo === 'falladas'
          ? 'No tienes fallos pendientes con esos filtros'
          : (this.cfg.tipo === 'sin-hacer' ? 'No quedan preguntas sin hacer con esos filtros'
            : 'No hay preguntas con esos filtros'));
        return;
      }
      const n = Math.max(1, Math.min(this.cfg.n || base.length, base.length));
      lista = (this.ajustes.barajar ? this.barajar(base) : base.slice()).slice(0, n);
    } else {
      const n = modo === 'simulacro' ? this.ajustes.simN : this.ajustes.testN;
      const base = this.ajustes.barajar ? this.barajar(disp) : disp.slice();
      lista = base.slice(0, Math.min(n, base.length));
    }

    if (this.ajustes.barajar && modo !== 'rango' && (modo === 'fallos' || modo === 'fallos-sesion')) {
      lista = this.barajar(lista);
    }

    const est = !!this.ajustes.correccionInmediata;
    const minutos = est ? 0
      : (modo === 'simulacro' ? this.ajustes.simMin
        : (modo === 'config' ? (this.cfg.min || 0)
          : (modo === 'oficial' ? (opts.min || 0) : 0)));

    this.sesion = {
      bancoId: this.banco.id,
      modo,
      titulo: modo === 'oficial' ? (this.exTitulo || 'Examen oficial')
        : (modo === 'config' ? 'Test personalizado' : ''),
      examenId: modo === 'oficial' ? (this.exId || null) : null,
      preguntas: lista.map((p) => ({ n: p.n, _banco: p._banco || this.banco.id, ejercicio: p.ejercicio || 1, bloque: p.bloque || '', enunciado: p.enunciado, opciones: p.opciones, correcta: p.correcta, reserva: !!p.reserva, fuente: this.fuenteDe(p), justificacion: p.justificacion || '', base: p.base || '' })),
      respuestas: {},
      corregidas: {},
      contadas: {},
      descartadas: {},
      dudas: {},
      idx: 0,
      inicio: Date.now(),
      fin: null,
      minutos,
      penal: (opts.penal != null ? opts.penal : this.ajustes.penal),
      correccionInmediata: est,
      tiempo: 0
    };
    this.exTitulo = null;
    this.exId = null;

    this._irRunner = true;
    this.guardarSesion();
    this.arrancarCrono();
    this.pintarPregunta();
    this.mostrarTab('tab-test');
  },

  guardarSesion() {
    if (this.sesion) this.dset('sesion', this.sesion);
  },

  arrancarCrono() {
    clearInterval(this._timer);
    const s = this.sesion;
    if (!s) return;
    const el = document.getElementById('test-cronometro');
    if (s.minutos > 0) {
      el.classList.remove('hidden');
      /* Si viene de una pausa, el reloj retoma con el tiempo que quedaba.
         Sin esto, continuar al dia siguiente entrega el test automaticamente. */
      if (s._restanteMs != null) {
        this._cronoFin = Date.now() + s._restanteMs;
        delete s._restanteMs;
      } else {
        this._cronoFin = s.inicio + s.minutos * 60000;
      }
    } else {
      el.classList.remove('hidden'); // en simulacro sin límite seguimos mostrando tiempo transcurrido
      this._cronoFin = 0;
      /* Sin límite: el cronometro sigue contando desde donde se quedo. */
      if (s._transcurridoMs != null) {
        s.inicio = Date.now() - s._transcurridoMs;
        delete s._transcurridoMs;
      }
    }
    this._timer = setInterval(() => {
      if (!this.sesion) return;
      if (this._cronoFin > 0) {
        const resta = (this._cronoFin - Date.now()) / 1000;
        el.textContent = this.mmss(resta);
        el.style.color = resta < 60 ? 'var(--mal)' : '';
        if (resta <= 0) { this.finalizar(true); }
      } else {
        el.textContent = this.mmss((Date.now() - this.sesion.inicio) / 1000);
      }
    }, 500);
  },

  /* ================= supuesto de hecho del caso práctico =================
     Las preguntas de caso (2º ejercicio) no se entienden sin el supuesto.
     El texto oficial va en datos/casos.js, indexado por id de banco. */

  casoDe(p) {
    const id = p && p._banco;
    if (!id) return '';
    // El supuesto solo se muestra en las preguntas del 2º ejercicio
    if (this.bloqueDe(p) !== 'caso') return '';
    // El supuesto viaja DENTRO del banco (banco.caso): lo guarda el importador
    // o se edita desde Gestion. window.CASOS queda como resto de los oficiales.
    const b = (this.bancos || []).find((x) => x.id === id) ||
              (this.dget('bancos', []) || []).find((x) => x.id === id);
    if (b && b.caso) return b.caso;
    const m = (typeof window !== 'undefined' && window.CASOS) || {};
    return m[id] || '';
  },

  pintarCaso(p) {
    const box = document.getElementById('caso-box');
    const txt = document.getElementById('caso-texto');
    if (!box || !txt) return;
    const caso = this.casoDe(p);
    if (!caso) {
      box.classList.add('hidden');
      box.classList.remove('abierto');
      txt.classList.add('hidden');
      txt.textContent = '';
      return;
    }
    box.classList.remove('hidden');
    txt.textContent = caso;
    const abierto = !!this._casoAbierto;
    box.classList.toggle('abierto', abierto);
    txt.classList.toggle('hidden', !abierto);
  },

  toggleCaso() {
    const box = document.getElementById('caso-box');
    const txt = document.getElementById('caso-texto');
    if (!box || !txt) return;
    this._casoAbierto = !this._casoAbierto;
    box.classList.toggle('abierto', this._casoAbierto);
    txt.classList.toggle('hidden', !this._casoAbierto);
  },

  pintarPregunta() {
    try {
      const s = this.sesion;
      if (!s) return;
      const p = s.preguntas[s.idx];
      if (!p) return;

      document.getElementById('test-progreso-txt').textContent = (s.idx + 1) + ' / ' + s.preguntas.length;
      document.getElementById('test-progress-bar').style.width = ((s.idx + 1) / s.preguntas.length * 100) + '%';

      const esPre = (p.fuente === 'preparador');
      const est = this.porPregunta[this.clave(p)];   // el pool reúne todos los exámenes: la clave lleva el banco de origen
      let hist = '';
      if (est && ((est.ok || 0) + (est.mal || 0)) > 0) {
        hist = ' <span class="hist-chip' + ((est.mal || 0) > UMBRAL_MUY_FALLADAS ? ' muy' : '') + '">' +
          'Aciertos ' + (est.ok || 0) + ' · Fallos ' + (est.mal || 0) + '</span>';
      }
      document.getElementById('pregunta-num').innerHTML =
        'Pregunta ' + (s.idx + 1) + ' · ' + (esPre ? 'Material del preparador' : 'Examen nº ' + p.n) +
        (p.reserva ? ' (reserva)' : '') +
        ' <span class="badge ' + (esPre ? 'pre' : 'ofi') + '">' + (esPre ? 'Daniel Dorta' : 'Oficial') + '</span>' + hist;

      document.getElementById('pregunta-enunciado').textContent = p.enunciado;
      this.pintarCaso(p);

      const cont = document.getElementById('opciones');
      cont.innerHTML = '';
      const elegida = s.respuestas[s.idx];
      const corregida = !!s.corregidas[s.idx];

      const descartadas = (s.descartadas && s.descartadas[s.idx]) || {};
      ['a', 'b', 'c', 'd'].forEach((l) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'opcion';
        btn.dataset.letra = l;

        if (corregida) {
          btn.classList.add('bloqueada');
          if (l === p.correcta) btn.classList.add('correcta');
          else if (l === elegida) btn.classList.add('incorrecta');
        } else if (l === elegida) {
          btn.classList.add('elegida');
        }
        if (!corregida && descartadas[l]) btn.classList.add('descartada');

        const txtOp = this.esc(p.opciones[l] || '');
        btn.innerHTML = '<span class="letra">' + l + '</span><span class="texto">' +
          (this.ajustes.trampas ? this.resaltarTrampas(txtOp) : txtOp) + '</span>';
        btn.addEventListener('click', () => this.responder(l));

        if (!corregida) {
          const x = document.createElement('span');
          x.className = 'opcion-x';
          x.textContent = descartadas[l] ? '↺' : '✕';
          x.title = descartadas[l] ? 'Recuperar esta opción' : 'Descartar esta opción';
          x.setAttribute('role', 'button');
          x.addEventListener('click', (ev) => { ev.stopPropagation(); this.descartar(l); });
          btn.appendChild(x);
        }

        cont.appendChild(btn);
      });

      // marcador en vivo
      let ok = 0, mal = 0, hechas = 0;
      Object.keys(s.respuestas).forEach((i) => {
        hechas++;
        if (s.corregidas[i]) {
          if (s.respuestas[i] === s.preguntas[i].correcta) ok++; else mal++;
        }
      });
      const marc = document.getElementById('test-marcador');
      if (s.correccionInmediata) {
        marc.innerHTML = '<span class="ok">' + ok + ' ✓</span> · <span class="mal">' + mal + ' ✗</span>';
      } else {
        marc.textContent = hechas + ' respondidas';
      }

      // feedback
      const fb = document.getElementById('feedback');
      if (corregida) {
        fb.classList.remove('hidden');
        const textoBien = p.opciones[p.correcta] || '';
        if (!elegida) {
          fb.className = 'feedback mal';
          fb.textContent = 'En blanco. La correcta es la ' + p.correcta.toUpperCase() + ' — ' + textoBien + '.';
        } else {
          const acierto = elegida === p.correcta;
          fb.className = 'feedback ' + (acierto ? 'ok' : 'mal');
          fb.textContent = acierto
            ? 'Correcta.'
            : 'Incorrecta. La correcta es la ' + p.correcta.toUpperCase() + ' — ' + textoBien + '.';
        }
        this.pintarJustificacion(p);
      } else {
        fb.classList.add('hidden');
        this.pintarJustificacion(null);
      }

      this.pintarNav();

      document.getElementById('btn-anterior').disabled = s.idx === 0;
      const ultima = s.idx === s.preguntas.length - 1;
      document.getElementById('btn-siguiente').textContent = ultima ? 'Ver resultados' : 'Siguiente';
      this.pintarBotonMemorizar();
      this.pintarBotonTrampas();
      this.pintarBotonDuda();
    } catch (e) {
      console.error('pintarPregunta', e);
    }
  },

  /* ===== Editor de la pregunta en curso (sin salir del test) ===== */

  abrirEditorPregunta() {
    const s = this.sesion;
    if (!s) return;
    const p = s.preguntas[s.idx];
    if (!p) return;
    this._editP = p;
    const $ = (id) => document.getElementById(id);
    $('ep-enun').value = p.enunciado || '';
    ['a', 'b', 'c', 'd'].forEach((l) => {
      $('ep-op-' + l).value = (p.opciones || {})[l] || '';
      const r = $('ep-ok-' + l);
      if (r) r.checked = (p.correcta === l);
    });
    $('ep-bloque').value = this.bloqueDe(p) || 'test';
    $('ep-ley').value = this.leyDe(p) || '';
    $('ep-base').value = p.base || '';
    $('ep-just').value = p.justificacion || '';
    const dl = document.getElementById('ep-leyes-dl');
    if (dl) {
      dl.innerHTML = this.leyesDisponibles()
        .map((x) => '<option value="' + this.esc(x.ley) + '">').join('');
    }
    $('modal-preg').classList.remove('hidden');
  },

  cerrarEditorPregunta() {
    const m = document.getElementById('modal-preg');
    if (m) m.classList.add('hidden');
    this._editP = null;
  },

  guardarEditorPregunta() {
    const p = this._editP;
    if (!p) return;
    const $ = (id) => document.getElementById(id);
    const enunciado = ($('ep-enun').value || '').trim();
    const opciones = {};
    ['a', 'b', 'c', 'd'].forEach((l) => {
      opciones[l] = ($('ep-op-' + l).value || '').trim();
    });
    const r = document.querySelector('#modal-preg input[type=radio]:checked');
    const correcta = r ? r.value : '';

    if (!enunciado) { this.toast('El enunciado no puede estar vacío'); return; }
    if (!correcta) { this.toast('Marca cuál es la opción correcta'); return; }
    if (!opciones[correcta]) { this.toast('La opción marcada como correcta está vacía'); return; }

    const cambios = {
      enunciado: enunciado,
      opciones: opciones,
      correcta: correcta,
      bloque: $('ep-bloque').value || 'test',
      ley: ($('ep-ley').value || '').trim(),
      base: ($('ep-base').value || '').trim(),
      justificacion: ($('ep-just').value || '').trim()
    };

    if (p._banco) this.guardarEdicion(p._banco, p.n, cambios);
    /* La sesion trabaja sobre COPIAS de la pregunta: si no se aplican aqui,
       se guarda en la DB pero la pantalla sigue mostrando lo viejo. */
    Object.assign(p, cambios);

    this.cerrarEditorPregunta();
    this.pintarPregunta();
    this.pushSync();
    this.toast('Pregunta actualizada');
  },

  pintarJustificacion(p) {
    const j = document.getElementById('justificacion');
    if (!j) return;
    if (!p) { j.classList.add('hidden'); j.innerHTML = ''; return; }
    const txt = p.justificacion || '';
    j.classList.remove('hidden');
    if (!txt) {
      j.innerHTML = '<div class="just-tit">Base legal</div>' +
        '<div class="just-txt vacio">Pendiente de justificar: esta pregunta aun no tiene la base legal cargada.</div>';
      return;
    }
    j.innerHTML = '<div class="just-tit">' + (p.base ? 'Base legal · ' + this.esc(p.base) : 'Por que esta es la correcta') + '</div>' +
      '<div class="just-txt">' + this.esc(txt) + '</div>';
  },

  setRevFiltro(f) {
    this._revFiltro = f || 'todas';
    this.$$('#rev-filtros [data-rev]').forEach((b) => b.classList.toggle('on', b.dataset.rev === this._revFiltro));
    const cont = document.getElementById('lista-revision');
    if (cont && !cont.classList.contains('hidden')) this.toggleRevision(true);
  },

  toggleRevision(forzar) {
    const cont = document.getElementById('lista-revision');
    const btn = document.getElementById('btn-revision');
    const s = this._ultimaSesion;
    if (!cont || !btn || !s) return;
    if (!forzar && !cont.classList.contains('hidden')) {
      cont.classList.add('hidden');
      btn.textContent = 'Mostrar todas las preguntas';
      return;
    }
    const filtro = this._revFiltro || 'todas';
    let html = '';
    let n = 0;
    s.preguntas.forEach((p, i) => {
      const r = s.respuestas[i];
      const tipo = !r ? 'blanca' : (r === p.correcta ? 'acertada' : 'fallada');
      if (filtro === 'falladas' && tipo !== 'fallada') return;
      if (filtro === 'blancas' && tipo !== 'blanca') return;
      if (filtro === 'acertadas' && tipo !== 'acertada') return;
      n++;
      const cls = tipo === 'blanca' ? 'bl' : (tipo === 'acertada' ? 'ok' : 'mal');
      const est = tipo === 'blanca' ? 'En blanco' : (tipo === 'acertada' ? 'Correcta' : 'Fallada');
      const pre = (p.fuente === 'preparador');
      html += '<div class="rev ' + cls + '">' +
        '<div class="rev-cab"><span class="rev-num">' + (i + 1) + '</span>' +
        '<span class="rev-est">' + est + '</span>' +
        '<span class="badge ' + (pre ? 'pre' : 'ofi') + '">' + (pre ? 'Daniel Dorta' : 'Oficial') + '</span></div>' +
        '<div class="rev-enun">' + this.esc(p.enunciado) + '</div>' +
        (this.casoDe(p) ? '<details class="caso-rev"><summary>Supuesto de hecho del caso</summary><div>' +
          this.esc(this.casoDe(p)) + '</div></details>' : '') +
        (r && r !== p.correcta ? '<div class="rev-tu">Tu respuesta: ' + r.toUpperCase() + ' — ' + this.esc(p.opciones[r] || '') + '</div>' : '') +
        (tipo === 'blanca' ? '<div class="rev-tu">No contestada</div>' : '') +
        '<div class="rev-ok">Correcta: ' + p.correcta.toUpperCase() + ' — ' + this.esc(p.opciones[p.correcta] || '') + '</div>' +
        (p.justificacion ? '<div class="rev-just"><b>' + this.esc(p.base || 'Base legal') + '</b> ' + this.esc(p.justificacion) + '</div>'
                         : '<div class="rev-just">Sin justificacion cargada.</div>') +
        '</div>';
    });
    cont.innerHTML = html || '<div class="rev-vacio">No hay preguntas en ese filtro.</div>';
    cont.classList.remove('hidden');
    btn.textContent = 'Ocultar la revision (' + n + ')';
  },

  responder(letra) {
    const s = this.sesion;
    if (!s) return;
    if (s.correccionInmediata && s.corregidas[s.idx]) return;

    if (s.descartadas) delete s.descartadas[s.idx];
    s.respuestas[s.idx] = letra;
    if (s.correccionInmediata) {
      s.corregidas[s.idx] = true;
      this.contarEnSesion(s.idx, letra === s.preguntas[s.idx].correcta, false);
      this.guardarSesion();
      this.pintarPregunta();
      return;
    }
    this.guardarSesion();
    this.pintarPregunta();
  },

  /* Tachar una opcion sin responderla (dudar entre dos y descartar el resto). */
  descartar(letra) {
    const s = this.sesion;
    if (!s) return;
    if (s.correccionInmediata && s.corregidas[s.idx]) return;
    s.descartadas = s.descartadas || {};
    const d = s.descartadas[s.idx] = s.descartadas[s.idx] || {};
    if (d[letra]) delete d[letra]; else d[letra] = true;
    // Si estaba elegida y la tachas, se retira la respuesta.
    if (d[letra] && s.respuestas[s.idx] === letra) delete s.respuestas[s.idx];
    this.guardarSesion();
    this.pintarPregunta();
  },

  blanco() {
    const s = this.sesion;
    if (!s) return;
    if (s.correccionInmediata && s.corregidas[s.idx]) return;
    if (s.descartadas) delete s.descartadas[s.idx];
    s.respuestas[s.idx] = '';
    if (s.correccionInmediata) {
      s.corregidas[s.idx] = true;
      this.contarEnSesion(s.idx, false, true);
    }
    this.guardarSesion();
    this.pintarPregunta();
  },

  irA(i) {
    const s = this.sesion;
    if (!s) return;
    if (i < 0 || i >= s.preguntas.length) return;
    s.idx = i;
    this.guardarSesion();
    this.pintarPregunta();
  },

  siguiente() {
    const s = this.sesion;
    if (!s) return;
    if (s.idx >= s.preguntas.length - 1) { this.finalizar(false); return; }
    this.irA(s.idx + 1);
  },

  anterior() { if (this.sesion) this.irA(this.sesion.idx - 1); },

  abandonar() {
    this.confirmar(
      '¿Descartar este test? Se perderá lo respondido y no contará en tus estadísticas.',
      'Descartar test',
      () => {
        clearInterval(this._timer);
        this.sesion = null;
        this.ddel('sesion');
        this._mostrarTab('tab-inicio');
        this.pintarInicio();
      },
      null,
      'Descartar',
      'Seguir en el test'
    );
  },

  finalizar(auto) {
    const s = this.sesion;
    if (!s) return;
    if (auto) { this._finalizar(true); return; }

    const blancas = s.preguntas.filter((p, i) =>
      s.respuestas[i] === undefined || s.respuestas[i] === '').length;

    if (blancas > 0) {
      this.confirmar(
        'Te quedan ' + blancas + ' pregunta' + (blancas === 1 ? '' : 's') +
        ' sin responder. Puedes ir a la primera o entregar igualmente.',
        'Quedan preguntas en blanco',
        () => this._finalizar(false),
        () => this._irAPrimeraBlanca(),
        'Entregar igual',
        'Ir a la primera'
      );
      return;
    }
    this._finalizar(false);
  },

  _finalizar(auto) {
    const s = this.sesion;
    if (!s) return;
    clearInterval(this._timer);
    s.fin = Date.now();
    s.tiempo = Math.round((s.fin - s.inicio) / 1000);

    const res = { ok: 0, mal: 0, blanco: 0, fallos: [], detalles: [] };
    s.contadas = s.contadas || {};
    s.preguntas.forEach((p, i) => {
      const r = s.respuestas[i];
      // En modo estudio ya se contabilizo al responder: no se cuenta dos veces.
      const yaContada = !!s.contadas[i];
      if (!r) {
        res.blanco++;
        if (!yaContada) this.contarEnSesion(i, false, true);
      } else if (r === p.correcta) {
        res.ok++;
        if (!yaContada) this.contarEnSesion(i, true, false);
      } else {
        res.mal++;
        if (!yaContada) this.contarEnSesion(i, false, false);
        res.fallos.push({ n: p.n, enunciado: p.enunciado, tu: r, correcta: p.correcta, justificacion: p.justificacion || '', base: p.base || '' });
      }
    });

    const total = s.preguntas.length;
    const nota = Math.max(0, (res.ok - s.penal * res.mal) / total * 10);
    res.total = total;
    res.nota = Math.round(nota * 100) / 100;
    res.pct = this.pct(res.ok, total);
    res.fecha = new Date().toISOString();
    res.modo = s.modo;
    res.bancoId = s.bancoId;
    res.tiempo = s.tiempo;
    res.titulo = s.titulo || '';
    res.examenId = s.examenId || null;

    res.fallosClaves = s.preguntas
      .filter((p, i) => s.respuestas[i] && s.respuestas[i] !== p.correcta)
      .map((p) => this.clave(p));

    /* Detalle para revisar el test entero despues: clave + respuesta.
       No se guarda el enunciado (se resuelve contra el banco actual): asi el
       historial no se come el localStorage. */
    res.preguntas = s.preguntas.map((p, i) => ({
      c: this.clave(p),
      r: s.respuestas[i] || ''
    }));

    /* Dudas: cuales marco y que tal le fue con ellas. */
    res.dudas = s.preguntas
      .map((p, i) => ((s.dudas && s.dudas[i]) ? this.clave(p) : null))
      .filter(Boolean);
    res.dudaOk = 0;
    res.dudaMal = 0;
    s.preguntas.forEach((p, i) => {
      if (!s.dudas || !s.dudas[i]) return;
      const rr = s.respuestas[i];
      if (!rr) return;                       // en blanco: no cuenta
      if (rr === p.correcta) res.dudaOk++; else res.dudaMal++;
    });
    const ds = this.dget('dudasStats', { ok: 0, mal: 0 }) || { ok: 0, mal: 0 };
    ds.ok = (ds.ok || 0) + res.dudaOk;
    ds.mal = (ds.mal || 0) + res.dudaMal;
    this.dset('dudasStats', ds);
    res.dudaStats = { ok: ds.ok, mal: ds.mal };

    this.historial.push(res);
    if (this.historial.length > 300) this.historial = this.historial.slice(-300);
    /* Solo los 60 ultimos conservan el detalle. */
    this.historial.forEach((r, i) => {
      if (i < this.historial.length - 60) delete r.preguntas;
    });

    this.dset('historial', this.historial);
    this.dset('porPregunta', this.porPregunta);
    this.dset('fallos', this.fallos);
    this.pushSync();

    // Recuento por examen oficial: veces hechos y mejor nota (para la lista de "Exámenes oficiales").
    if (s.examenId) {
      const h = this.examenesHechos[s.examenId] || { veces: 0, mejor: 0, ultima: null };
      h.veces = (h.veces || 0) + 1;
      h.mejor = Math.max(h.mejor || 0, res.nota);
      h.ultima = res.fecha;
      this.examenesHechos[s.examenId] = h;
      this.dset('examenesHechos', this.examenesHechos);
    }

    // MemorIA: cuenta el repaso del dia y saca la pregunta si llega a 5 dias.
    if (s.modo === 'memoria') {
      s.preguntas.forEach((p, i) => {
        this.registrarRepaso(this.clave(p), s.respuestas[i] === p.correcta);
      });
      this.pintarMemoria();
    }

    this.ddel('sesion');

    this._ultimosFallos = s.preguntas.filter((p, i) => s.respuestas[i] && s.respuestas[i] !== p.correcta);
    this._ultimaSesion = s;
    this._ultimoRes = res;

    this.sesion = null;
    this.pintarResultados();
    this.mostrarTab('tab-resultados');
    this.pintarInicio();
    this.pintarStats();
  },

  pintarResultados() {
    try {
      const res = this._ultimoRes;
      if (!res) return;
      const elNota = document.getElementById('resultado-nota');
      elNota.textContent = res.nota.toFixed(2);
      elNota.className = 'nota ' + (res.pct >= 50 ? 'ok' : 'mal');

      document.getElementById('resultado-titulo').textContent =
        res.ok + ' acierto' + (res.ok === 1 ? '' : 's') + ' · ' +
        res.mal + ' fallo' + (res.mal === 1 ? '' : 's') + ' · ' +
        res.blanco + ' en blanco';
      document.getElementById('resultado-detalle').innerHTML =
        'Acierto: <strong>' + res.pct + '%</strong> · Tiempo: ' + this.mmss(res.tiempo) +
        '<br>Nota orientativa sobre 10' + (this._ultimaSesion && this._ultimaSesion.penal > 0
          ? ' (' + this.txtPenal(this._ultimaSesion.penal) + ')' : ' (sin penalización)') + '.';

      /* Dudas: recuento de esta sesion + consejo con el acumulado. */
      const dEl = document.getElementById('resultado-dudas');
      if (dEl) {
        const nD = (res.dudas || []).length;
        if (!nD) {
          dEl.innerHTML = '';
        } else {
          const dOk = res.dudaOk || 0;
          const dMal = res.dudaMal || 0;
          let txt = '<b>' + nD + '</b> marcada' + (nD === 1 ? '' : 's') + ' con duda';
          if (dOk + dMal > 0) txt += ' · has acertado ' + dOk + ' de ' + (dOk + dMal);
          const st = res.dudaStats || { ok: 0, mal: 0 };
          const tot = (st.ok || 0) + (st.mal || 0);
          if (tot >= 5) {
            const pct = Math.round(st.ok / tot * 100);
            if (pct >= 70) {
              txt += '<br><b>Aciertas el ' + pct + '% de las dudosas.</b> ' +
                'Te sabes más de lo que crees: juégatela y deja de marcar tanto.';
            } else if (pct <= 45) {
              txt += '<br><b>Aciertas solo el ' + pct + '% de las dudosas.</b> ' +
                'Cuando dudes, revisa antes de contestar: la corazonada te está costando puntos.';
            } else {
              txt += '<br>Aciertas el ' + pct + '% de las dudosas: ' +
                'ni te sobra ni te falta confianza, sigue así.';
            }
          } else if (tot > 0) {
            txt += '<br>Con ' + tot + ' respuesta' + (tot === 1 ? '' : 's') +
              ' dudosa' + (tot === 1 ? '' : 's') + ' todavía no hay datos para aconsejarte.';
          }
          dEl.innerHTML = txt;
        }
      }
      const bDudas = document.getElementById('btn-repetir-dudas');
      if (bDudas) bDudas.classList.toggle('hidden', !(res.dudas && res.dudas.length));

      // Mensaje de racha: compara esta nota con la media de las anteriores.
      const rachaEl = document.getElementById('resultado-racha');
      if (rachaEl) {
        const h = this.historial;
        const actual = h[h.length - 1] || res;
        const previas = h.slice(Math.max(0, h.length - 6), h.length - 1);
        rachaEl.className = 'racha hidden';
        rachaEl.textContent = '';
        if (previas.length >= 3) {
          const media = previas.reduce((a, r) => a + (r.nota || 0), 0) / previas.length;
          const dif = (actual.nota || 0) - media;
          if (dif > 0.2) {
            rachaEl.className = 'racha sube';
            rachaEl.textContent = 'Vas en racha: esta nota sube ' + dif.toFixed(2) +
              ' puntos sobre tu media de las últimas ' + previas.length + ' pruebas.';
          } else if (dif < -0.2) {
            rachaEl.className = 'racha baja';
            rachaEl.textContent = 'Esta nota baja ' + Math.abs(dif).toFixed(2) +
              ' puntos respecto a tu media reciente. Repasa los fallos antes de la siguiente.';
          } else {
            rachaEl.className = 'racha';
            rachaEl.textContent = 'Vas estable: misma franja que tus últimas ' + previas.length + ' pruebas.';
          }
        }
      }

      // La revision arranca siempre en "todas".
      this._revFiltro = 'todas';
      this.$$('#rev-filtros [data-rev]').forEach((b) => b.classList.toggle('on', b.dataset.rev === 'todas'));

      const tot = res.total || 1;
      const wo = document.getElementById('res-afb-ok');
      const wm = document.getElementById('res-afb-mal');
      const wb = document.getElementById('res-afb-bl');
      if (wo) {
        wo.style.width = (res.ok / tot * 100) + '%';
        wm.style.width = (res.mal / tot * 100) + '%';
        wb.style.width = (res.blanco / tot * 100) + '%';
      }

      const cont = document.getElementById('lista-fallos');
      cont.innerHTML = '';
      if (!res.fallos.length) {
        cont.innerHTML = '<div class="vacio">Ningún fallo. Enhorabuena.</div>';
      } else {
        res.fallos.forEach((f) => {
          const d = document.createElement('div');
          d.className = 'fallo';
          d.innerHTML = '<div class="fallo-num">Pregunta ' + f.n + '</div>' +
            '<div class="fallo-enun">' + this.esc(f.enunciado) + '</div>' +
            '<div class="fallo-tu">Tu respuesta: ' + f.tu.toUpperCase() + '</div>' +
            '<div class="fallo-ok">Correcta: ' + f.correcta.toUpperCase() + '</div>' +
            (f.justificacion ? '<div class="fallo-just"><b>' + this.esc(f.base || 'Base legal') + '</b> ' + this.esc(f.justificacion) + '</div>' : '');
          cont.appendChild(d);
        });
      }
      document.getElementById('btn-repetir-fallos').classList.toggle('hidden', !res.fallos.length);
    } catch (e) {
      console.error('pintarResultados', e);
    }
  },

  /* ================= lista de tests (terminados y a medias) ================= */

  setHistFiltro(f) {
    this._histFiltro = f || 'todos';
    this.$$('#hist-filtros [data-hist]').forEach((b) => b.classList.toggle('on', b.dataset.hist === this._histFiltro));
    this.pintarListaTests();
  },

  pintarListaTests() {
    const el = document.getElementById('lista-tests');
    if (!el) return;

    const pausadas = (this.dget('pausadas', []) || []).map((s) => ({
      tipo: 'abierto',
      id: s._id,
      fecha: s._guardada || new Date(s.inicio || Date.now()).toISOString(),
      modo: s.modo,
      titulo: s.titulo || '',
      hechas: Object.keys(s.respuestas || {}).length,
      total: (s.preguntas || []).length
    }));

    const terminados = (this.historial || []).map((r) => ({
      tipo: 'terminado',
      id: r.fecha,
      fecha: r.fecha,
      modo: r.modo,
      titulo: r.titulo || '',
      ok: r.ok || 0, mal: r.mal || 0, blanco: r.blanco || 0,
      total: r.total || 0, nota: r.nota, pct: r.pct || 0,
      fallosClaves: r.fallosClaves || [],
      tieneDetalle: !!(r.preguntas && r.preguntas.length)
    }));

    const f = this._histFiltro || 'todos';
    let lista = f === 'abiertos' ? pausadas : (f === 'terminados' ? terminados : pausadas.concat(terminados));
    lista = lista.slice().sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));

    if (!lista.length) {
      el.innerHTML = '<div class="mem-vacio">' +
        (f === 'abiertos' ? 'No tienes ningún test a medias.' :
         f === 'terminados' ? 'Todavía no has terminado ningún test.' :
         'Aún no hay tests. Empieza uno desde la pestaña Test.') + '</div>';
      return;
    }

    const nombres = {
      simulacro: 'Simulacro', test: 'Test rápido', rango: 'Por rango',
      fallos: 'Repaso de fallos', 'fallos-sesion': 'Fallos de la sesión',
      config: 'Test personalizado', oficial: 'Examen oficial', memoria: 'MemorIA'
    };

    el.innerHTML = lista.map((x) => {
      const nombre = x.titulo || nombres[x.modo] || 'Test';
      const fecha = this.fechaCorta(x.fecha);

      if (x.tipo === 'abierto') {
        const pct = x.total ? Math.round((x.hechas / x.total) * 100) : 0;
        return '<div class="test-item abierto">' +
          '<div class="test-item-cab"><span class="test-badge abierto">A medias</span>' +
          '<span class="test-item-fecha">' + fecha + '</span></div>' +
          '<div class="test-item-t">' + this.esc(nombre) + '</div>' +
          '<div class="test-item-m">' + x.hechas + ' de ' + x.total + ' respondidas · ' + pct + '%</div>' +
          '<div class="progress" style="margin:8px 0"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
          '<div class="test-nav" style="margin-top:6px">' +
            '<button class="btn-pri" type="button" data-continuar="' + this.esc(x.id) + '">Continuar</button>' +
            '<button class="btn-sec" type="button" data-descartar="' + this.esc(x.id) + '">Descartar</button>' +
          '</div></div>';
      }

      const nFallos = (x.fallosClaves || []).length;
      return '<div class="test-item terminado">' +
        '<div class="test-item-cab"><span class="test-badge ok">' + (x.nota != null ? Number(x.nota).toFixed(2) : '—') + '</span>' +
        '<span class="test-item-fecha">' + fecha + '</span></div>' +
        '<div class="test-item-t">' + this.esc(nombre) + '</div>' +
        '<div class="test-item-m">' + x.ok + ' aciertos · ' + x.mal + ' fallos · ' + x.blanco +
          ' en blanco · ' + x.pct + '%</div>' +
        ((x.tieneDetalle || nFallos)
          ? '<div class="test-nav" style="margin-top:6px">' +
              (x.tieneDetalle
                ? '<button class="btn-sec" type="button" data-ver="' + this.esc(x.fecha) +
                  '">Ver preguntas</button>'
                : '') +
              (nFallos
                ? '<button class="btn-pri" type="button" data-repasar="' + this.esc(x.fecha) +
                  '">Repasar falladas (' + nFallos + ')</button>'
                : '') +
            '</div>'
          : '<div class="test-item-m" style="opacity:.6;margin-top:5px">Sin fallos que repasar</div>') +
        '</div>';
    }).join('');

    el.querySelectorAll('[data-continuar]').forEach((b) =>
      b.addEventListener('click', () => this.continuarPausada(b.dataset.continuar)));
    el.querySelectorAll('[data-descartar]').forEach((b) =>
      b.addEventListener('click', () => this.descartarPausada(b.dataset.descartar)));
    el.querySelectorAll('[data-repasar]').forEach((b) =>
      b.addEventListener('click', () => this.repasarFalladasDe(b.dataset.repasar)));
    el.querySelectorAll('[data-ver]').forEach((b) =>
      b.addEventListener('click', () => this.abrirVisor(b.dataset.ver)));
  },

  repasarDudasDeUltima() {
    const s = this._ultimaSesion;
    if (!s) { this.toast('No hay un test reciente'); return; }
    const lista = (s.preguntas || []).filter((p, i) => s.dudas && s.dudas[i]);
    if (!lista.length) { this.toast('Ese test no tenía preguntas marcadas con duda'); return; }
    this.iniciarConLista(lista, 'Repaso de dudas');
  },

  repasarFalladasDe(fecha) {
    const h = (this.historial || []).find((r) => r.fecha === fecha);
    if (!h) { this.toast('No encuentro ese test'); return; }
    const claves = h.fallosClaves || [];
    if (!claves.length) { this.toast('Ese test no tiene fallos que repasar'); return; }
    const set = new Set(claves);
    const lista = this.poolGlobal().filter((p) => set.has(this.clave(p)));
    if (!lista.length) { this.toast('Esas preguntas ya no están en el banco'); return; }
    this.iniciarConLista(lista, 'Repaso de falladas');
  },

  /* Crea una sesion a partir de una lista de preguntas ya resuelta. */
  iniciarConLista(lista, titulo) {
    if (!lista || !lista.length) return;
    this.sesion = {
      bancoId: this.banco ? this.banco.id : (lista[0]._banco || ''),
      modo: 'repaso',
      titulo: titulo || 'Repaso',
      examenId: null,
      preguntas: lista.map((p) => ({
        n: p.n,
        _banco: p._banco || (this.banco ? this.banco.id : ''),
        ejercicio: p.ejercicio || 1,
        bloque: p.bloque || '',
        enunciado: p.enunciado,
        opciones: p.opciones,
        correcta: p.correcta,
        reserva: !!p.reserva,
        fuente: this.fuenteDe(p),
        justificacion: p.justificacion || '',
        base: p.base || ''
      })),
      respuestas: {}, corregidas: {}, contadas: {}, descartadas: {}, dudas: {},
      idx: 0, inicio: Date.now(), fin: null, minutos: 0,
      penal: this.ajustes.penal, correccionInmediata: false, tiempo: 0
    };
    this._irRunner = true;
    this.guardarSesion();
    this.arrancarCrono();
    this.pintarPregunta();
    this.mostrarTab('tab-test');
  },

  /* ================= visor de un test ya hecho =================
     Permite recorrer el test pregunta a pregunta, con lo contestado,
     la correcta y la justificacion, filtrando por acierto/fallo/blanco. */

  mapaClaves() {
    const m = {};
    this.poolGlobal().forEach((p) => { m[this.clave(p)] = p; });
    return m;
  },

  estadoVisor(x) {
    if (!x || !x.r) return 'bl';
    return (x.p && x.r === x.p.correcta) ? 'ok' : 'mal';
  },

  abrirVisor(fecha) {
    let res = null;
    if (fecha) res = (this.historial || []).find((r) => r.fecha === fecha);
    else res = this._ultimoRes;
    if (!res) { this.toast('No encuentro ese test'); return; }
    if (!res.preguntas || !res.preguntas.length) {
      this.toast('Ese test es anterior a la v26 y no guardó el detalle');
      return;
    }
    const mapa = this.mapaClaves();
    this._visor = {
      res: res,
      filtro: 'todas',
      idx: 0,
      items: res.preguntas.map((x) => ({ p: mapa[x.c] || null, c: x.c, r: x.r || '' }))
    };
    const lista = document.getElementById('res-lista');
    const vis = document.getElementById('visor-rev');
    if (lista) lista.classList.add('hidden');
    if (vis) vis.classList.remove('hidden');
    this.pintarVisor();
    window.scrollTo({ top: 0 });
  },

  cerrarVisor() {
    this._visor = null;
    const lista = document.getElementById('res-lista');
    const vis = document.getElementById('visor-rev');
    if (vis) vis.classList.add('hidden');
    if (lista) lista.classList.remove('hidden');
    window.scrollTo({ top: 0 });
  },

  filtroVisor() {
    const v = this._visor;
    if (!v) return [];
    return v.items.filter((x) => {
      const e = this.estadoVisor(x);
      if (v.filtro === 'ok') return e === 'ok';
      if (v.filtro === 'mal') return e === 'mal';
      if (v.filtro === 'bl') return e === 'bl';
      if (v.filtro === 'duda') return ((v.res.dudas || []).indexOf(x.c) >= 0);
      return true;
    });
  },

  setFiltroVisor(f) {
    if (!this._visor) return;
    this._visor.filtro = f || 'todas';
    this._visor.idx = 0;
    this.pintarVisor();
  },

  moverVisor(d) {
    if (!this._visor) return;
    const lista = this.filtroVisor();
    const i = this._visor.idx + d;
    if (i < 0 || i >= lista.length) return;
    this._visor.idx = i;
    this.pintarVisor();
  },

  htmlPreguntaVisor(x) {
    const p = x.p;
    if (!p) {
      return '<div class="rev-vacio">Esta pregunta ya no está en el banco actual, ' +
        'así que no se puede mostrar. La respuesta guardada fue: ' +
        this.esc(x.r ? x.r.toUpperCase() : 'en blanco') + '.</div>';
    }
    const est = this.estadoVisor(x);
    const cls = est === 'ok' ? 'ok' : (est === 'mal' ? 'mal' : 'bl');
    const txt = est === 'ok' ? 'Correcta' : (est === 'mal' ? 'Fallada' : 'En blanco');

    let ops = '';
    ['a', 'b', 'c', 'd'].forEach((l) => {
      const esOk = l === p.correcta;
      const esTu = l === x.r;
      let c = 'vo-op';
      if (esOk) c += ' ok';
      else if (esTu) c += ' mal';
      ops += '<div class="' + c + '"><span class="letra">' + l + '</span>' +
        '<span class="texto">' + this.esc((p.opciones || {})[l] || '') + '</span>' +
        (esTu && !esOk ? '<span class="vo-tu">tu respuesta</span>' : '') +
        '<span class="vo-marca">' + (esOk ? '✓' : (esTu ? '✗' : '')) + '</span></div>';
    });

    return '<div class="visor-preg ' + cls + '">' +
      '<div class="visor-preg-cab">' +
        '<span class="rev-num">' + (p.n != null ? p.n : '') + '</span>' +
        '<span class="rev-est">' + txt + '</span>' +
        '<span class="badge ' + (p.fuente === 'preparador' ? 'pre' : 'ofi') + '">' +
          (p.fuente === 'preparador' ? 'Daniel Dorta' : 'Oficial') + '</span>' +
      '</div>' +
      '<div class="rev-enun">' + this.esc(p.enunciado) + '</div>' +
      (this.casoDe(p) ? '<details class="caso-rev"><summary>Supuesto de hecho del caso</summary><div>' +
        this.esc(this.casoDe(p)) + '</div></details>' : '') +
      ops +
      '<div class="rev-ok">Correcta: ' + p.correcta.toUpperCase() + ' — ' +
        this.esc((p.opciones || {})[p.correcta] || '') + '</div>' +
      (p.justificacion
        ? '<div class="rev-just"><b>' + this.esc(p.base || 'Base legal') + '</b> ' +
          this.esc(p.justificacion) + '</div>'
        : '<div class="rev-just">Sin justificación cargada.</div>') +
      '</div>';
  },

  pintarVisor() {
    const v = this._visor;
    if (!v) return;
    const r = v.res;
    const set = (id, txt) => { const e = document.getElementById(id); if (e) e.textContent = txt; };

    set('visor-titulo', r.titulo || 'Test');
    set('visor-meta', this.fechaCorta(r.fecha) + ' · ' + (r.total || 0) + ' preguntas · ' +
      this.mmss(r.tiempo || 0) + (r.penal > 0 ? ' · ' + this.txtPenal(r.penal) : ' · sin penalización'));
    const nEl = document.getElementById('visor-nota');
    if (nEl) {
      nEl.textContent = (r.nota != null ? Number(r.nota).toFixed(2) : '—');
      nEl.className = 'visor-nota ' + ((r.pct || 0) >= 50 ? 'ok' : 'mal');
    }

    const cuenta = { ok: 0, mal: 0, bl: 0 };
    v.items.forEach((x) => { cuenta[this.estadoVisor(x)]++; });
    set('vf-ok', cuenta.ok);
    set('vf-mal', cuenta.mal);
    set('vf-bl', cuenta.bl);
    const nDudas = ((r.dudas || []).length);
    set('vf-duda', nDudas);
    this.$$('#visor-filtros [data-vf]').forEach((b) =>
      b.classList.toggle('on', b.dataset.vf === v.filtro));

    const lista = this.filtroVisor();
    const cuerpo = document.getElementById('visor-cuerpo');
    const ant = document.getElementById('visor-ant');
    const sig = document.getElementById('visor-sig');
    if (!lista.length) {
      if (cuerpo) cuerpo.innerHTML = '<div class="rev-vacio">No hay preguntas en ese filtro.</div>';
      set('visor-pos', '0 / 0');
      if (ant) ant.disabled = true;
      if (sig) sig.disabled = true;
      return;
    }
    if (v.idx >= lista.length) v.idx = lista.length - 1;
    if (v.idx < 0) v.idx = 0;
    if (cuerpo) cuerpo.innerHTML = this.htmlPreguntaVisor(lista[v.idx]);
    set('visor-pos', (v.idx + 1) + ' / ' + lista.length);
    if (ant) ant.disabled = v.idx === 0;
    if (sig) sig.disabled = v.idx >= lista.length - 1;
  },

  /* ================= estadísticas ================= */

  pintarStats() {
    try {
      this.pintarStatsGlobal();
      this.pintarGrafico();
      this.pintarStatsLeyes();
      this.pintarMasFalladas();
      this.pintarHistorial();
    } catch (e) {
      console.error('pintarStats', e);
    }
  },

  /* ---------- racha diaria ---------- */

  registrarActividad(n) {
    const hoy = this.hoyISO();
    const act = this.dget('actividad', {}) || {};
    act[hoy] = (act[hoy] || 0) + (n || 1);
    this.dset('actividad', act);
  },

  rachaDias() {
    const act = this.dget('actividad', {}) || {};
    const d = new Date();
    if (!act[this.hoyISO(d)]) d.setDate(d.getDate() - 1);
    let racha = 0;
    for (let i = 0; i < 3650; i++) {
      if (!act[this.hoyISO(d)]) break;
      racha++;
      d.setDate(d.getDate() - 1);
    }
    return racha;
  },

  preguntasHoy() {
    const act = this.dget('actividad', {}) || {};
    return act[this.hoyISO()] || 0;
  },

  /* ---------- acierto por ley ---------- */

  pintarStatsLeyes() {
    const el = document.getElementById('stats-leyes');
    if (!el) return;
    const acc = {};
    this.poolGlobal().forEach((p) => {
      const st = this.porPregunta[this.clave(p)];
      if (!st) return;
      const t = (st.ok || 0) + (st.mal || 0);
      if (!t) return;
      const l = this.leyDe(p);
      if (!l) return;
      const a = acc[l] = acc[l] || { ok: 0, tot: 0 };
      a.ok += st.ok || 0;
      a.tot += t;
    });

    const lista = Object.keys(acc).map((ley) => ({
      ley: ley, ok: acc[ley].ok, tot: acc[ley].tot,
      pct: Math.round(acc[ley].ok / acc[ley].tot * 100)
    })).sort((a, b) => a.pct - b.pct || b.tot - a.tot);

    if (!lista.length) {
      el.innerHTML = '<div class="mem-vacio">Todavía no hay datos por ley. Haz algún test.</div>';
      return;
    }

    el.innerHTML = lista.map((x) =>
      '<div class="ley-item">' +
        '<div class="ley-cab"><span class="ley-nombre">' + this.esc(x.ley) + '</span>' +
        '<span class="ley-pct ' + (x.pct >= 50 ? 'ok' : 'mal') + '">' + x.pct + '%</span></div>' +
        '<div class="ley-barra"><i class="' + (x.pct >= 50 ? '' : 'mal') + '" style="width:' + x.pct + '%"></i></div>' +
        '<div class="ley-meta">' + x.ok + ' aciertos de ' + x.tot + ' respuestas</div>' +
      '</div>').join('');
  },

  /* ---------- buscador de preguntas ---------- */

  buscar(texto) {
    const el = document.getElementById('resultados-busqueda');
    if (!el) return;
    const q = String(texto || '').trim().toLowerCase();
    if (q.length < 2) { el.innerHTML = ''; return; }

    const res = [];
    this.poolGlobal().forEach((p) => {
      const enun = String(p.enunciado || '').toLowerCase();
      const base = String(p.base || '').toLowerCase();
      const ops = ['a', 'b', 'c', 'd'].map((l) => String((p.opciones || {})[l] || '')).join(' ').toLowerCase();
      if (enun.indexOf(q) !== -1 || base.indexOf(q) !== -1 || ops.indexOf(q) !== -1) res.push(p);
    });

    if (!res.length) { el.innerHTML = '<div class="mem-vacio">Sin resultados.</div>'; return; }

    el.innerHTML = res.slice(0, 30).map((p) => {
      const st = this.porPregunta[this.clave(p)] || {};
      return '<div class="res-busqueda">' +
        '<div class="enun">' + this.esc(p.enunciado) + '</div>' +
        '<div class="meta">' + this.esc(this.leyDe(p) || 'Sin base legal') +
          ' · ' + this.esc(this.txtBloqueP(p)) +
          ' · Aciertos ' + (st.ok || 0) + ' / Fallos ' + (st.mal || 0) + '</div>' +
        '<div class="meta" style="margin-top:4px"><b>Correcta:</b> ' +
          String(p.correcta || '').toUpperCase() + ') ' +
          this.esc((p.opciones || {})[p.correcta] || '') + '</div>' +
      '</div>';
    }).join('') +
    (res.length > 30 ? '<div class="mem-vacio">Mostrando 30 de ' + res.length + '. Afina la búsqueda.</div>' : '');
  },

  txtBloqueP(p) {
    return { test: 'Test', caso: 'Caso práctico', informatica: 'Informática' }[this.bloqueDe(p)] || '';
  },

  pintarStatsGlobal() {
    const el = document.getElementById('stats-global');
    if (!el) return;
    const h = this.historial;
    const totalPreg = h.reduce((a, r) => a + (r.total || 0), 0);
    const totalOk = h.reduce((a, r) => a + (r.ok || 0), 0);
    const pct = totalPreg > 0 ? Math.round((totalOk / totalPreg) * 100) : 0;
    const mejor = h.length ? Math.max.apply(null, h.map((r) => r.pct || 0)) : 0;
    const ultimas = h.slice(-5);
    const pctUlt5 = ultimas.length
      ? Math.round(ultimas.reduce((a, r) => a + (r.pct || 0), 0) / ultimas.length) : 0;

    el.innerHTML =
      this.mini(h.length, 'Tests realizados') +
      this.mini(totalPreg, 'Preguntas contestadas') +
      this.mini(pct + '%', 'Acierto global', pct >= 50 ? 'ok' : 'mal') +
      this.mini(mejor + '%', 'Mejor test') +
      this.mini(pctUlt5 + '%', 'Media últimos 5', pctUlt5 >= 50 ? 'ok' : 'mal') +
      this.mini(this.rachaDias(), 'Días seguidos', this.rachaDias() > 0 ? 'ok' : '') +
      this.mini(this.preguntasHoy(), 'Preguntas hoy') +
      this.mini(this.fallosDeBanco().length, 'Fallos pendientes') +
      this.mini(this.muyFalladasDeBanco(), 'Muy falladas', this.muyFalladasDeBanco() ? 'mal' : '');
  },

  pintarGrafico() {
    const el = document.getElementById('stats-grafico');
    if (!el) return;
    const h = this.historial.slice(-20);
    if (!h.length) { el.innerHTML = '<div class="vacio">Todavía no hay tests.</div>'; return; }
    el.innerHTML = h.map((r) => {
      const p = r.pct || 0;
      const cls = p >= 50 ? 'ok' : 'mal';
      return '<div class="barra-wrap" title="' + p + '%">' +
        '<div class="barra ' + cls + '" style="height:' + Math.max(3, p) + '%"></div>' +
        '<div class="barra-txt">' + p + '</div></div>';
    }).join('');
  },

  pintarMasFalladas() {
    const el = document.getElementById('stats-falladas');
    if (!el || !this.banco) return;
    const porPreg = this.poolGlobal()
      .map((p) => {
        const s = this.porPregunta[this.clave(p)];
        if (!s) return null;
        const t = (s.ok || 0) + (s.mal || 0);
        if (!t || !(s.mal > 0)) return null;
        return { p, ok: s.ok || 0, mal: s.mal || 0, t, ratio: (s.mal || 0) / t };
      })
      .filter(Boolean)
      .sort((a, b) => b.ratio - a.ratio || b.mal - a.mal)
      .slice(0, 10);

    if (!porPreg.length) { el.innerHTML = '<div class="vacio">Aún no has fallado ninguna pregunta.</div>'; return; }

    el.innerHTML = porPreg.map((x) =>
      '<div class="fallo"><div class="fallo-num">Pregunta ' + x.p.n + ' · ' +
      x.mal + ' fallo(s) de ' + x.t + ' intento(s)</div>' +
      '<div class="fallo-enun">' + this.esc(x.p.enunciado) + '</div>' +
      '<div class="fallo-ok">Correcta: ' + x.p.correcta.toUpperCase() + '</div></div>'
    ).join('');
  },

  pintarHistorial() {
    const el = document.getElementById('stats-historial');
    if (!el) return;
    const h = this.historial.slice(-30).reverse();
    if (!h.length) { el.innerHTML = '<div class="vacio">Sin historial.</div>'; return; }
    const nombres = { simulacro: 'Simulacro', test: 'Test', rango: 'Rango', fallos: 'Fallos', 'fallos-sesion': 'Fallos de la sesión', config: 'Personalizado', oficial: 'Examen oficial' };
    el.innerHTML = h.map((r) =>
      '<div class="hist-item"><span>' + this.fechaCorta(r.fecha) + ' · ' +
      (nombres[r.modo] || r.modo || 'Test') + ' · ' + r.ok + '/' + r.total + '</span>' +
      '<span class="hist-pct ' + ((r.pct || 0) >= 50 ? 'ok' : 'mal') + '">' + (r.pct || 0) + '%</span></div>'
    ).join('');
  },

  /* ================= sincronización entre dispositivos ================= */

  initSync() {
    try {
      if (typeof SyncTJ === 'undefined') return;
      SyncTJ.cuenta = this.cuenta;
      const act = SyncTJ.cargar();
      const inp = document.getElementById('sy-codigo');
      if (inp) inp.value = SyncTJ.codigo || '';
      this.pintarSyncEstado();
      if (act) this.pullSync(true);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') this.pullSync(false);
      });
    } catch (e) {
      console.warn('initSync', e);
    }
  },

  pintarSyncEstado(txt) {
    const el = document.getElementById('sy-estado');
    if (!el) return;
    if (txt) { el.textContent = txt; return; }
    if (!SyncTJ.activo) { el.textContent = 'Sin sincronización.'; return; }
    const hora = SyncTJ._ultimoPull
      ? new Date(SyncTJ._ultimoPull).toLocaleTimeString('es-ES')
      : 'pendiente';
    el.textContent = 'Activa con la clave «' + SyncTJ.codigo + '». Última lectura: ' + hora + '.';
  },

  activarSync() {
    const inp = document.getElementById('sy-codigo');
    const c = ((inp && inp.value) || '').trim();
    if (c.length < 4) { this.toast('La clave debe tener al menos 4 caracteres'); return; }
    SyncTJ.guardar(c, true);
    SyncTJ.cuenta = this.cuenta;
    this.pintarSyncEstado('Conectando…');
    this.pullSync(true).then(() => { this.pushSync(true); this.reintentarSugerencias(); });
  },

  desactivarSync() {
    SyncTJ.guardar(null, false);
    this.pintarSyncEstado();
    this.toast('Sincronización desactivada en este dispositivo');
  },

  async pullSync(forzar) {
    if (!SyncTJ.activo) return 0;
    if (!forzar && Date.now() - SyncTJ._ultimoPull < 30000) return 0;
    try {
      SyncTJ.cuenta = this.cuenta;
      const rem = await SyncTJ.pull();
      const cambios = this.mergeRemoto(rem);
      this.pintarSyncEstado();
      if (cambios) {
        this.pintarGestion();
        this.pintarInicio();
        this.pintarStats();
        this.toast('Sincronizado: ' + cambios + ' cambio(s) recibidos');
      }
      return cambios;
    } catch (e) {
      console.warn('sync pull', e);
      this.pintarSyncEstado('No se pudo leer (' + e.message + ')');
      return 0;
    }
  },

  /* Une lo que llega del servidor con lo local sin pisar lo que ya hay. */
  mergeRemoto(rem) {
    if (!rem) return 0;
    let cambios = 0;

    const locales = this.dget('bancos', []) || [];
    const porId = {};
    locales.forEach((b) => { if (b && b.id) porId[b.id] = b; });
    (rem.bancos || []).forEach((b) => {
      if (!b || !b.id) return;
      const l = porId[b.id];
      if (!l || (b.preguntas || []).length > (l.preguntas || []).length) {
        porId[b.id] = b;
        cambios++;
      }
    });
    if (cambios) this.dset('bancos', Object.keys(porId).map((k) => porId[k]));

    const edL = this.dget('ediciones', {}) || {};
    const edR = rem.ediciones || {};
    let edNuevas = 0;
    Object.keys(edR).forEach((k) => {
      if (!edL[k]) { edL[k] = edR[k]; edNuevas++; }
    });
    if (edNuevas) { this.dset('ediciones', edL); cambios += edNuevas; }

    const pr = rem.progreso || {};

    if (Array.isArray(pr.historial)) {
      const h = this.dget('historial', []) || [];
      const vistos = new Set(h.map((x) => x.fecha + '|' + x.modo + '|' + x.total));
      const nuevos = pr.historial.filter((x) => !vistos.has(x.fecha + '|' + x.modo + '|' + x.total));
      if (nuevos.length) { this.dset('historial', h.concat(nuevos)); cambios += nuevos.length; }
    }

    if (pr.memoria) {
      const mL = this.dget('memoria', {}) || {};
      let n = 0;
      Object.keys(pr.memoria).forEach((k) => {
        const r = pr.memoria[k], l = mL[k];
        if (!l || (r.dias || 0) > (l.dias || 0)) { mL[k] = r; n++; }
      });
      if (n) { this.dset('memoria', mL); cambios += n; }
    }

    if (pr.porPregunta) {
      const pl = this.dget('porPregunta', {}) || {};
      let n = 0;
      Object.keys(pr.porPregunta).forEach((k) => {
        const r = pr.porPregunta[k] || {};
        const l = pl[k] || { ok: 0, mal: 0 };
        const ok = Math.max(r.ok || 0, l.ok || 0);
        const mal = Math.max(r.mal || 0, l.mal || 0);
        if (ok !== (l.ok || 0) || mal !== (l.mal || 0)) { pl[k] = { ok: ok, mal: mal }; n++; }
      });
      if (n) { this.dset('porPregunta', pl); cambios += n; }
    }

    if (pr.actividad) {
      const al = this.dget('actividad', {}) || {};
      let n = 0;
      Object.keys(pr.actividad).forEach((k) => {
        const v = Math.max(pr.actividad[k] || 0, al[k] || 0);
        if (v !== (al[k] || 0)) { al[k] = v; n++; }
      });
      if (n) { this.dset('actividad', al); cambios += n; }
    }

    if (cambios) this.cargarEstado();
    return cambios;
  },

  pushSync(ya) {
    if (typeof SyncTJ === 'undefined' || !SyncTJ.activo) return;
    if (SyncTJ._enviando) { SyncTJ._pendiente = true; return; }
    clearTimeout(this._syTimer);
    const hacer = async () => {
      SyncTJ._enviando = true;
      try {
        SyncTJ.cuenta = this.cuenta;
        const bancos = this.dget('bancos', []) || [];
        const ediciones = this.dget('ediciones', {}) || {};
        const progreso = {
          historial: this.dget('historial', []) || [],
          memoria: this.dget('memoria', {}) || {},
          porPregunta: this.dget('porPregunta', {}) || {},
          actividad: this.dget('actividad', {}) || {}
        };
        const remotos = (await SyncTJ.listarBancos()).map((x) => x.id);
        await SyncTJ.pushBancos(bancos, remotos);
        await SyncTJ.pushEstado(ediciones, progreso);
        this.pintarSyncEstado('Guardado a las ' + new Date().toLocaleTimeString('es-ES'));
      } catch (e) {
        console.warn('sync push', e);
        this.pintarSyncEstado('No se pudo guardar (' + e.message + ')');
      } finally {
        SyncTJ._enviando = false;
        if (SyncTJ._pendiente) { SyncTJ._pendiente = false; this.pushSync(true); }
      }
    };
    if (ya) hacer(); else this._syTimer = setTimeout(hacer, 1500);
  },

  /* ================= sugerencias ================= */

  enviarSugerencia() {
    const tipo = (document.getElementById('sug-tipo') || {}).value || 'mejora';
    const txt = ((document.getElementById('sug-texto') || {}).value || '').trim();
    if (txt.length < 5) { this.toast('Escribe un poco más'); return; }

    const obj = {
      tipo: tipo,
      texto: txt,
      cuenta: this.cuenta,
      version: APP_VERSION,
      fecha: new Date().toISOString(),
      agente: String(navigator.userAgent || '').slice(0, 120),
      enviada: false
    };
    const lst = this.dget('sugerencias', []) || [];
    lst.push(obj);
    this.dset('sugerencias', lst);

    const area = document.getElementById('sug-texto');
    if (area) area.value = '';
    this.pintarSugerencias();
    const est = document.getElementById('sug-estado');
    if (est) est.textContent = 'Guardada. Enviando…';
    this.pushSugerencia(obj);
  },

  async pushSugerencia(obj) {
    const est = document.getElementById('sug-estado');
    if (typeof SyncTJ === 'undefined') {
      if (est) est.textContent = 'Guardada en este dispositivo (sin conexión con el servidor).';
      return;
    }
    try {
      await SyncTJ.enviarSugerencia(obj);
      obj.enviada = true;
      const lst = this.dget('sugerencias', []) || [];
      const i = lst.indexOf(obj);
      if (i >= 0) { lst[i] = obj; this.dset('sugerencias', lst); }
      if (est) est.textContent = 'Enviada. Gracias.';
      this.toast('Sugerencia enviada');
      this.pintarSugerencias();
    } catch (e) {
      console.warn('sugerencia', e);
      if (est) est.textContent = 'Guardada aquí, pero no se pudo enviar (' + e.message + ').';
    }
  },

  reintentarSugerencias() {
    const lst = this.dget('sugerencias', []) || [];
    const pend = lst.filter((s) => !s.enviada);
    pend.forEach((s) => this.pushSugerencia(s));
    return pend.length;
  },

  pintarSugerencias() {
    const el = document.getElementById('sug-lista');
    if (!el) return;
    const lst = (this.dget('sugerencias', []) || []).slice().reverse();
    if (!lst.length) {
      el.innerHTML = '<div class="ges-vacio">Todavía no has enviado ninguna.</div>';
      return;
    }
    const tipos = { mejora: 'Mejora', fallo: 'Fallo', contenido: 'Contenido', otro: 'Otro' };
    el.innerHTML = lst.slice(0, 30).map((s) =>
      '<div class="ges-item"><div class="ges-cab">' +
        '<span class="ges-badge">' + this.esc(tipos[s.tipo] || s.tipo) + '</span>' +
        '<span class="ges-badge">' + this.esc(String(s.fecha || '').slice(0, 16).replace('T', ' ')) + '</span>' +
        (s.enviada ? '<span class="ges-badge edit">enviada</span>'
                   : '<span class="ges-badge">pendiente</span>') +
      '</div>' +
      '<div style="white-space:pre-wrap;font-size:.85rem;line-height:1.5">' +
        this.esc(s.texto) + '</div></div>').join('');
  },

  /* ================= gestión de preguntas ================= */

  gesFiltro() {
    if (!this._ges) {
      this._ges = { bloques: ['test', 'caso', 'informatica'], ley: 'todas', just: 'todas', q: '', limite: 25 };
    }
    return this._ges;
  },

  poolGestion() {
    const f = this.gesFiltro();
    const q = String(f.q || '').toLowerCase().trim();
    return this.poolGlobal().filter((p) => {
      if (f.bloques.length < 3 && f.bloques.indexOf(this.bloqueDe(p)) === -1) return false;
      if (f.ley === '__sin__') {
        const l = this.leyDe(p);
        if (l && l !== 'Otras') return false;
      } else if (f.ley !== 'todas' && this.leyDe(p) !== f.ley) {
        return false;
      }
      const conJust = !!String(p.justificacion || '').trim();
      if (f.just === '__sin__' && conJust) return false;
      if (f.just === '__con__' && !conJust) return false;
      if (q) {
        const enun = String(p.enunciado || '').toLowerCase();
        const ops = ['a', 'b', 'c', 'd']
          .map((l) => String((p.opciones || {})[l] || '').toLowerCase()).join(' ');
        if (enun.indexOf(q) === -1 && ops.indexOf(q) === -1) return false;
      }
      return true;
    });
  },

  nombreBanco(id) {
    const b = (this.bancos || []).find((x) => x.id === id);
    return b ? (b.titulo || id) : (id || 'banco');
  },

  pintarGestion() {
    const el = document.getElementById('ges-lista');
    if (!el) return;
    const f = this.gesFiltro();

    this.$$('#ges-bloque [data-bloque]').forEach((b) =>
      b.classList.toggle('on', f.bloques.indexOf(b.dataset.bloque) !== -1));

    const leyes = this.leyesDisponibles();
    const sel = document.getElementById('ges-ley');
    if (sel) {
      const sinLey = this.poolGlobal().filter((p) => {
        const l = this.leyDe(p);
        return !l || l === 'Otras';
      }).length;
      sel.innerHTML = ['<option value="todas">Todas las leyes</option>',
        '<option value="__sin__">(sin ley establecida) · ' + sinLey + '</option>']
        .concat(leyes.map((x) => '<option value="' + this.esc(x.ley) + '">' +
          this.esc(x.ley) + ' (' + x.n + ')</option>')).join('');
      sel.value = f.ley;
    }

    const selJ = document.getElementById('ges-just');
    if (selJ) {
      const pool = this.poolGlobal();
      const nSin = pool.filter((p) => !String(p.justificacion || '').trim()).length;
      selJ.innerHTML = [
        '<option value="todas">Todas (' + pool.length + ')</option>',
        '<option value="__sin__">(sin justificar) · ' + nSin + '</option>',
        '<option value="__con__">Justificadas · ' + (pool.length - nSin) + '</option>'
      ].join('');
      selJ.value = f.just || 'todas';
    }

    const bus = document.getElementById('ges-buscar');
    if (bus && bus.value !== f.q) bus.value = f.q;

    const lista = this.poolGestion();
    const cont = document.getElementById('ges-cont');
    if (cont) {
      cont.textContent = lista.length + ' pregunta' + (lista.length === 1 ? '' : 's') +
        ' con estos filtros · mostrando ' + Math.min(f.limite, lista.length);
    }

    const tot = document.getElementById('ges-total');
    if (tot) {
      const imp = this.dget('bancos', []) || [];
      const nImp = imp.reduce((a, b) => a + ((b.preguntas || []).length), 0);
      tot.textContent = this.poolGlobal().length + ' preguntas en total · ' +
        nImp + ' importadas · banco oficial no cargado';
    }

    const ed = this.dget('ediciones', {}) || {};
    const leyesTodas = leyes.map((x) => x.ley);

    if (!lista.length) {
      el.innerHTML = '<div class="ges-vacio">No hay preguntas con esos filtros.</div>';
      const m0 = document.getElementById('ges-mas');
      if (m0) m0.classList.add('hidden');
      return;
    }

    el.innerHTML = lista.slice(0, f.limite).map((p, i) => {
      const banco = p._banco || '';
      const k = banco + '#' + p.n;
      const esEdit = !!ed[k];
      const ley = this.leyDe(p);

      const ops = ['a', 'b', 'c', 'd'].map((l) =>
        '<div class="ges-op">' +
          '<input type="radio" name="ges-ok-' + i + '" value="' + l + '"' +
            (p.correcta === l ? ' checked' : '') + '>' +
          '<span class="letra">' + l.toUpperCase() + '</span>' +
          '<input type="text" class="ges-optxt" data-op="' + l + '" value="' +
            this.esc((p.opciones || {})[l] || '') + '">' +
        '</div>').join('');

      const leyInput = '<input class="ges-ley-input" data-campo="ley" list="ges-leyes-dl" ' +
        'value="' + this.esc(ley || '') + '" placeholder="Escribe o elige una ley…">';

      const bloqueOpts = [
        ['test', 'Test · 1er ejercicio'],
        ['caso', 'Caso práctico · 2º'],
        ['informatica', 'Informática · 3º']
      ].map((par) => '<option value="' + par[0] + '"' +
        (this.bloqueDe(p) === par[0] ? ' selected' : '') + '>' + par[1] + '</option>').join('');

      const tieneJust = !!String(p.justificacion || '').trim();
      return '<div class="ges-item' + (esEdit ? ' editada' : '') +
        '" data-banco="' + this.esc(banco) + '" data-n="' + p.n + '">' +
        '<div class="ges-cab">' +
          '<span class="ges-badge">' + this.esc(this.nombreBanco(banco)) + ' · nº ' + p.n + '</span>' +
          '<span class="ges-badge">' + this.esc(this.txtBloqueP(p)) + '</span>' +
          '<span class="ges-badge">' + this.esc(ley || 'sin ley') + '</span>' +
          (tieneJust ? '<span class="ges-badge just-ok">justificada</span>'
                     : '<span class="ges-badge just-pend">sin justificar</span>') +
          (esEdit ? '<span class="ges-badge edit">editada</span>' : '') +
        '</div>' +
        '<textarea class="ges-enun" data-campo="enunciado">' + this.esc(p.enunciado) + '</textarea>' +
        ops +
        '<div class="ges-just">' +
          '<input class="ges-base" data-campo="base" list="ges-leyes-dl" value="' +
            this.esc(p.base || '') + '" placeholder="Base legal · art. 34.1 Ley 15/2015">' +
          '<textarea class="ges-jtxt" data-campo="justificacion" ' +
            'placeholder="Por qué esta opción es la correcta y por qué fallan las otras…">' +
            this.esc(p.justificacion || '') + '</textarea>' +
        '</div>' +
        '<div class="ges-meta">' +
          '<select data-campo="bloque">' + bloqueOpts + '</select>' +
          leyInput +
          '<button class="ges-guardar" type="button">Guardar</button>' +
        '</div>' +
        (this.bloqueDe(p) === 'caso'
          ? '<div class="ges-caso-fila"><button class="btn-sec ges-caso" type="button" data-caso="' +
            this.esc(banco) + '">Supuesto de hecho del caso' +
            (this.casoDe(p) ? ' ✓' : ' — falta') + '</button></div>'
          : '') +
      '</div>';
    }).join('');

    // Sugerencias de ley para el desplegable editable
    let dl = document.getElementById('ges-leyes-dl');
    if (!dl) {
      dl = document.createElement('datalist');
      dl.id = 'ges-leyes-dl';
      document.body.appendChild(dl);
    }
    dl.innerHTML = leyes.map((x) => '<option value="' + this.esc(x.ley) + '">').join('');

    const mas = document.getElementById('ges-mas');
    if (mas) mas.classList.toggle('hidden', lista.length <= f.limite);
  },

  /* ===== supuesto de hecho de un banco (caso practico) ===== */

  abrirCasoBanco(bancoId) {
    const b = (this.bancos || []).find((x) => x.id === bancoId) ||
              (this.dget('bancos', []) || []).find((x) => x.id === bancoId);
    if (!b) { this.toast('No encuentro ese test'); return; }
    this._casoBanco = bancoId;
    const t = document.getElementById('caso-tit');
    if (t) t.textContent = b.titulo || bancoId;
    const a = document.getElementById('caso-area');
    if (a) a.value = b.caso || '';
    document.getElementById('modal-caso').classList.remove('hidden');
  },

  cerrarCasoBanco() {
    document.getElementById('modal-caso').classList.add('hidden');
    this._casoBanco = null;
  },

  guardarCasoBanco() {
    const id = this._casoBanco;
    if (!id) return;
    const txt = (document.getElementById('caso-area').value || '').trim();
    const imp = this.dget('bancos', []) || [];
    const b = imp.find((x) => x.id === id);
    if (!b) { this.toast('No encuentro ese test'); return; }
    if (txt) b.caso = txt; else delete b.caso;
    this.dset('bancos', imp);
    const base = Array.isArray(window.BANCOS) ? window.BANCOS : [];
    this.bancos = base.concat(imp);
    this.cerrarCasoBanco();
    this.pintarGestion();
    this.pushSync();
    this.toast(txt ? 'Supuesto guardado' : 'Supuesto borrado');
    if (this.sesion) this.pintarPregunta();
  },

  guardarDesdeItem(item) {
    if (!item) return;
    const banco = item.dataset.banco;
    const num = parseInt(item.dataset.n, 10);
    const enunciado = ((item.querySelector('[data-campo="enunciado"]') || {}).value || '').trim();
    const opciones = {};
    item.querySelectorAll('.ges-optxt').forEach((inp) => { opciones[inp.dataset.op] = inp.value.trim(); });
    const radio = item.querySelector('input[type=radio]:checked');
    const correcta = radio ? radio.value : '';
    const bloque = (item.querySelector('[data-campo="bloque"]') || {}).value || '';
    const ley = (item.querySelector('[data-campo="ley"]') || {}).value || '';
    const base = (item.querySelector('[data-campo="base"]') || {}).value || '';
    const justificacion = (item.querySelector('[data-campo="justificacion"]') || {}).value || '';

    if (!enunciado) { this.toast('El enunciado no puede estar vacío'); return; }
    if (!correcta) { this.toast('Marca cuál es la opción correcta'); return; }
    if (!opciones[correcta]) { this.toast('La opción marcada como correcta está vacía'); return; }

    this.guardarEdicion(banco, num, {
      enunciado: enunciado,
      opciones: opciones,
      correcta: correcta,
      bloque: bloque,
      ley: ley,
      base: base.trim(),
      justificacion: justificacion.trim()
    });
    item.classList.add('editada');
    this.pintarGestion();
    this.pushSync();
  },

  vaciarPreguntas() {
    const imp = this.dget('bancos', []) || [];
    const n = imp.reduce((a, b) => a + ((b.preguntas || []).length), 0);
    const ed = this.dget('ediciones', {}) || {};
    this.confirmar(
      'Se quitarán ' + n + ' preguntas importadas y ' + Object.keys(ed).length +
      ' correcciones. El historial y las estadísticas se conservan.',
      'Vaciar preguntas',
      () => this._vaciarPreguntas(),
      null, 'Vaciar', 'Cancelar'
    );
  },

  _vaciarPreguntas() {
    this.ddel('bancos');
    this.ddel('ediciones');
    this._ges = null;
    this.cargarEstado();
    this.banco = this.bancos[0] || null;
    this.pintarGestion();
    this.pintarInicio();
    this.pintarStats();
    this.pushSync(true);
    this.toast('Preguntas vaciadas');
  },

  /* ================= importar PDF ================= */

  abrirImportPDF() {
    document.getElementById('modal-ajustes').classList.add('hidden');
    document.getElementById('file-pdf').click();
  },

  /* Extrae el texto de un PDF. Devuelve tambien cuantas paginas y fragmentos
     ha visto, para poder diagnosticar sin adivinar. */
  async leerPDF(file, extra) {
    if (typeof pdfjsLib === 'undefined') throw new Error('pdf.js no está cargado');
    const buf = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument(Object.assign({
      data: buf,
      // Sin estos dos, pdf.js no decodifica las fuentes no estandar y el
      // texto sale vacio en silencio: la app lo daba por "escaneado".
      cMapUrl: 'vendor/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: 'vendor/standard_fonts/'
    }, extra || {})).promise;

    let texto = '';
    let items = 0;
    let conTexto = 0;
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      let cont;
      try {
        cont = await page.getTextContent();
      } catch (e) {
        cont = { items: [] };
      }
      let ultimaY = null;
      (cont.items || []).forEach((it) => {
        items++;
        const str = (it && it.str) ? it.str : '';
        if (str.trim()) conTexto++;
        const y = (it && it.transform) ? it.transform[5] : null;
        if (ultimaY !== null && y !== null && Math.abs(y - ultimaY) > 4) texto += '\n';
        texto += str;
        if (it && it.hasEOL) texto += '\n';
        if (y !== null) ultimaY = y;
      });
      texto += '\n';
    }
    return { texto: texto, paginas: pdf.numPages, items: items, conTexto: conTexto };
  },

  /* ---------- limpieza del texto que sale de un PDF o de un OCR ---------- */

  /* Quita cabeceras y pies que el OCR convierte en lineas de contenido.
     El pie de Daniel Dorta acababa siendo la opcion d) de alguna pregunta. */
  limpiarTextoPDF(texto) {
    let t = String(texto || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ');
    const ruido = [
      /^[^\n]*preparadordaniel[^\n]*$/gim,
      /^[^\n]*danieldortajusticia[^\n]*$/gim,
      /^[^\n]*daniel dorta justicia[^\n]*$/gim,
      /^[^\n]*PREPARADOR DE OPOSICIONES[^\n]*$/gim,
      /^[^\n]*\bDANIEL DORTA\b[^\n]*$/gim,
      /^[^\n]*\bP[áa]gina \d+( de \d+)?\b[^\n]*$/gim,
      /^[^\n]*\bwww\.[^\s]+[^\n]*$/gim,
      /^[^\n]*\bhttps?:\/\/[^\s]+[^\n]*$/gim
    ];
    ruido.forEach((re) => { t = t.replace(re, ''); });
    return t.replace(/\n{3,}/g, '\n\n');
  },

  /* Una "opcion" que en realidad es contacto, publicidad o basura. */
  esOpcionBasura(s) {
    const x = String(s || '').trim().toLowerCase();
    if (x.length < 2) return true;
    if (/@|gmail|instagram|facebook|whatsapp|telegram|www\.|https?:\/\//.test(x)) return true;
    if (/preparadordaniel|daniel dorta/.test(x)) return true;
    return false;
  },

  /* Marcas de opcion a) b) c) d), tolerando el ruido tipico del OCR:
     "Cc)", "a.-", "a )" y letras duplicadas. */
  marcasOpcion(t) {
    const re = /(?:^|\n) *([a-dA-D])[a-dA-D]? *[\)\.\-–—]+ */g;
    const out = [];
    let m;
    while ((m = re.exec(t)) !== null) {
      out.push({ letra: m[1].toLowerCase(), pos: m.index, ini: re.lastIndex });
    }
    return out;
  },

  /* Parser por grupos de opciones.
     Antes se cortaba el texto por el numero de pregunta; si el OCR se comia un
     numero, el enunciado de una pregunta se juntaba con las opciones de la
     siguiente. Ahora el ancla es la opcion a): cada pregunta va de una a) a la
     siguiente, y el enunciado es lo que hay entre el ultimo numero y esa a). */
  parsearPreguntas(texto) {
    const t = this.limpiarTextoPDF(texto);
    const marcas = this.marcasOpcion(t);
    if (!marcas.length) return [];

    // Agrupar {a,b,c,d} desde cada 'a' hasta el siguiente
    const grupos = [];
    let cur = null;
    marcas.forEach((m) => {
      if (m.letra === 'a') {
        if (cur) grupos.push(cur);
        cur = { a: m };
      } else if (cur && !cur[m.letra]) {
        cur[m.letra] = m;
      }
    });
    if (cur) grupos.push(cur);

    const reNum = /(?:^|\n) *[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{0,3}[.,]? *(\d{1,3})\s*[\.\)\-–—]+\s+/g;
    const out = [];
    this._pdfPreambulo = '';

    grupos.forEach((g, k) => {
      const letras = ['a', 'b', 'c', 'd'].filter((l) => g[l]);
      if (letras.length < 3) return;

      const finGrupo = (k + 1 < grupos.length) ? grupos[k + 1].a.pos : t.length;

      // Enunciado: desde el ultimo numero de pregunta anterior a la a)
      const antes = t.slice(0, g.a.pos);
      let iniEnun = 0;
      let num = '';
      let mn;
      reNum.lastIndex = 0;
      while ((mn = reNum.exec(antes)) !== null) {
        iniEnun = mn.index;
        num = mn[1];
      }
      if (k === 0) this._pdfPreambulo = t.slice(0, iniEnun).trim();
      let enunciado = t.slice(iniEnun, g.a.pos).trim();
      enunciado = enunciado.replace(/^[^\n]*?\d{1,3}\s*[\.\)\-–—]+\s*/, '').trim();
      if (enunciado.length < 10) return;

      // Respuesta explicita, si el examen la trae escrita
      let correcta = '';
      const trozo = t.slice(g.a.pos, finGrupo);
      const mr = trozo.match(/(?:respuesta|soluci[oó]n)\s*(?:correcta)?\s*[:\-–—]?\s*([a-dA-D])\b/i) ||
                 trozo.match(/\bcorrecta\s*[:\-–—]\s*([a-dA-D])\b/i);
      if (mr) correcta = mr[1].toLowerCase();

      const opciones = { a: '', b: '', c: '', d: '' };
      letras.forEach((l, i) => {
        const desde = g[l].ini;
        let hasta;
        if (i + 1 < letras.length) {
          hasta = g[letras[i + 1]].pos;
        } else {
          // La ultima opcion termina donde empieza la siguiente pregunta
          const resto = t.slice(desde, finGrupo);
          const m2 = resto.match(/\n *[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{0,3}[.,]? *\d{1,3}\s*[\.\)\-–—]+\s+/);
          hasta = m2 ? desde + m2.index : finGrupo;
        }
        let val = String(t.slice(desde, hasta)).replace(/\s+/g, ' ').trim();
        if (this.esOpcionBasura(val)) return;
        opciones[l] = val;
      });

      const rellenas = ['a', 'b', 'c', 'd'].filter((l) => opciones[l]);
      if (rellenas.length < 3) return;

      out.push({
        n: out.length + 1,
        num: num,
        enunciado: enunciado.replace(/\s+/g, ' ').trim(),
        opciones,
        correcta: (correcta && opciones[correcta]) ? correcta : '',
        fuente: 'preparador'
      });
    });

    return out;
  },

  async importarPDF(event) {
    const f = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!f) return;
    this._pdfTitulo = f.name.replace(/\.pdf$/i, '');
    this._pdfFile = f;
    this.toast('Leyendo el PDF…');
    try {
      let r = await this.leerPDF(f);

      if (!r.texto.trim()) {
        this.toast('Reintentando con otras fuentes…');
        const alternativas = [
          { disableFontFace: true, useSystemFonts: true },
          { disableFontFace: true, isEvalSupported: false, useSystemFonts: true }
        ];
        for (let k = 0; k < alternativas.length && !r.texto.trim(); k++) {
          try { r = await this.leerPDF(f, alternativas[k]); }
          catch (e2) { console.warn('reintento PDF', e2); }
        }
      }

      if (!r.texto.trim()) {
        this.mostrarImportTexto(r, false);
        return;
      }

      const preguntas = this.parsearPreguntas(r.texto);
      if (!preguntas.length) {
        this.mostrarImportTexto(r, true);
        return;
      }

      this._pdfPreguntas = preguntas;
      this.mostrarRevisionPDF();
    } catch (e) {
      console.error('importarPDF', e);
      this.toast('No se pudo leer el PDF: ' + (e.message || e));
    }
  },

  /* El PDF no se deja leer: se ofrece pegar el texto. Nunca dejamos al
     usuario con un "parece un escaneo" cuando puede que no lo sea. */
  mostrarImportTexto(diag, habiaTexto) {
    const msg = document.getElementById('texto-pdf-msg');
    if (msg) {
      msg.innerHTML = habiaTexto
        ? 'El PDF sí tiene texto (' + diag.conTexto + ' fragmentos en ' + diag.paginas +
          ' páginas), pero no he reconocido el formato de las preguntas. Pega el texto y lo intento otra vez.'
        : 'No he podido extraer texto de ese PDF (' + diag.paginas + ' páginas, ' +
          diag.items + ' fragmentos, ' + diag.conTexto + ' con texto). Puede que la capa de texto ' +
          'no sea legible para el lector. Pega el texto a mano y seguimos.';
    }
    const a = document.getElementById('texto-pdf-area');
    if (a) a.value = '';
    document.getElementById('modal-texto-pdf').classList.remove('hidden');
    setTimeout(() => { if (a) a.focus(); }, 120);
  },

  procesarTextoPegado() {
    const a = document.getElementById('texto-pdf-area');
    const t = ((a && a.value) || '').trim();
    if (!t) { this.toast('Pega primero el texto del examen'); return; }
    const preguntas = this.parsearPreguntas(t);
    if (!preguntas.length) {
      this.toast('No he reconocido preguntas en ese texto');
      return;
    }
    document.getElementById('modal-texto-pdf').classList.add('hidden');
    this._pdfPreguntas = preguntas;
    this.mostrarRevisionPDF();
  },

  cerrarImportTexto() {
    document.getElementById('modal-texto-pdf').classList.add('hidden');
    const btn = document.getElementById('btn-ocr-pdf');
    if (btn) { btn.disabled = false; btn.textContent = 'Leerlo con OCR (recomendado)'; }
    const prog = document.getElementById('ocr-progreso');
    if (prog) prog.classList.add('hidden');
  },

  /* OCR en el navegador con tesseract.js. Para PDFs con el texto convertido
     a curvas (los de Daniel Dorta): se ve perfecto pero no hay nada que leer. */
  async ocrPDF(file, onProgress) {
    if (typeof Tesseract === 'undefined') throw new Error('OCR no disponible');
    const buf = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({
      data: buf,
      cMapUrl: 'vendor/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: 'vendor/standard_fonts/'
    }).promise;
    const total = pdf.numPages;
    this._ocrPag = 1;
    this._ocrTotal = total;

    // El worker resuelve las rutas relativas contra su propia URL, asi que
    // hay que pasarle URLs absolutas o buscaria vendor/tesseract/vendor/...
    const base = new URL('vendor/tesseract/', location.href).href;
    const worker = await Tesseract.createWorker('spa', 1, {
      workerPath: base + 'worker.min.js',
      corePath: base + 'tesseract-core-simd-lstm.wasm.js',
      langPath: base + 'lang',
      logger: (m) => {
        if (m && m.status === 'recognizing text' && onProgress) {
          const pct = ((this._ocrPag - 1) + (m.progress || 0)) / total;
          onProgress(pct, this._ocrPag, total);
        }
      }
    });

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    let texto = '';

    try {
      for (let i = 1; i <= total; i++) {
        this._ocrPag = i;
        if (onProgress) onProgress((i - 1) / total, i, total);
        const page = await pdf.getPage(i);
        const vp = page.getViewport({ scale: 2.2 });
        canvas.width = Math.floor(vp.width);
        canvas.height = Math.floor(vp.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        const res = await worker.recognize(canvas);
        texto += ((res && res.data && res.data.text) || '') + '\n\n';
        if (onProgress) onProgress(i / total, i, total);
      }
    } finally {
      try { await worker.terminate(); } catch (e) {}
    }
    return { texto: texto, paginas: total };
  },

  async lanzarOCR() {
    const f = this._pdfFile;
    if (!f) { this.toast('Vuelve a elegir el PDF'); return; }
    const btn = document.getElementById('btn-ocr-pdf');
    const prog = document.getElementById('ocr-progreso');
    const fill = document.getElementById('ocr-barra-fill');
    const txt = document.getElementById('ocr-txt');

    if (btn) { btn.disabled = true; btn.textContent = 'Leyendo con OCR…'; }
    if (prog) prog.classList.remove('hidden');
    if (fill) fill.style.width = '0%';
    if (txt) txt.textContent = 'Preparando el OCR… la primera vez tarda un poco.';

    try {
      const r = await this.ocrPDF(f, (pct, pag, total) => {
        if (fill) fill.style.width = Math.round(pct * 100) + '%';
        if (txt) txt.textContent = 'Página ' + pag + ' de ' + total + ' · ' + Math.round(pct * 100) + '%';
      });

      const preguntas = this.parsearPreguntas(r.texto);
      if (!preguntas.length) {
        if (txt) txt.textContent = 'OCR terminado, pero no he reconocido preguntas. Prueba a pegar el texto a mano.';
        if (btn) { btn.disabled = false; btn.textContent = 'Reintentar OCR'; }
        return;
      }
      this._pdfPreguntas = preguntas;
      this._pdfTexto = r.texto;
      document.getElementById('modal-texto-pdf').classList.add('hidden');
      this.mostrarRevisionPDF();
    } catch (e) {
      console.error('OCR', e);
      if (txt) txt.textContent = 'El OCR ha fallado: ' + (e.message || e);
      if (btn) { btn.disabled = false; btn.textContent = 'Reintentar OCR'; }
    }
  },

  mostrarRevisionPDF() {
    const preguntas = this._pdfPreguntas || [];
    const modal = document.getElementById('modal-pdf');
    document.getElementById('pdf-titulo').value = this._pdfTitulo || '';
    const conResp = preguntas.filter((p) => p.correcta).length;
    document.getElementById('pdf-resumen').innerHTML =
      'Detectadas <strong>' + preguntas.length + '</strong> preguntas · ' +
      '<strong>' + conResp + '</strong> con respuesta correcta reconocida.' +
      (conResp < preguntas.length
        ? '<br><span style="color:#b45309">Marca la correcta en las que falten o no se guardarán.</span>'
        : '');

    /* Supuesto de hecho: se ofrece si el bloque es caso pratico o si el texto
       previo a la primera pregunta es largo (es el relato del caso). */
    const wrapCaso = document.getElementById('pdf-caso-wrap');
    const areaCaso = document.getElementById('pdf-caso');
    const esCaso = (document.getElementById('pdf-bloque').value === 'caso');
    const pre = (this._pdfPreambulo || '').trim();
    if (wrapCaso) {
      wrapCaso.classList.toggle('hidden', !(esCaso || pre.length >= 150));
      if (areaCaso && !areaCaso.value.trim() && pre.length >= 150) areaCaso.value = pre;
    }

    const el = document.getElementById('pdf-lista');
    el.innerHTML = preguntas.map((p, i) => {
      const ops = ['a', 'b', 'c', 'd'].filter((l) => p.opciones[l]).map((l) =>
        '<div>' + l.toUpperCase() + ') ' +
        (p.correcta === l ? '<b class="ok">' + this.esc(p.opciones[l]) + '</b>' : this.esc(p.opciones[l])) +
        '</div>').join('');
      const sel = '<select class="pdf-item-sel" data-pdf-resp="' + i + '">' +
        '<option value="">— correcta —</option>' +
        ['a', 'b', 'c', 'd'].filter((l) => p.opciones[l]).map((l) =>
          '<option value="' + l + '"' + (p.correcta === l ? ' selected' : '') + '>' + l.toUpperCase() + '</option>').join('') +
        '</select>';
      return '<div class="pdf-item' + (p.incluir === false ? ' off' : '') + '">' +
        '<div class="pdf-item-cab">' +
          '<label style="display:flex;align-items:center;gap:6px">' +
            '<input type="checkbox" data-pdf-inc="' + i + '"' + (p.incluir === false ? '' : ' checked') + '> Pregunta ' + (i + 1) +
          '</label>' + sel +
        '</div>' +
        '<div class="pdf-item-enun">' + this.esc(p.enunciado) + '</div>' +
        '<div class="pdf-item-ops">' + ops + '</div>' +
      '</div>';
    }).join('');

    el.querySelectorAll('[data-pdf-inc]').forEach((c) => {
      c.addEventListener('change', () => {
        const i = parseInt(c.dataset.pdfInc, 10);
        this._pdfPreguntas[i].incluir = c.checked;
        c.closest('.pdf-item').classList.toggle('off', !c.checked);
        this.actualizarBotonPDF();
      });
    });
    el.querySelectorAll('[data-pdf-resp]').forEach((s) => {
      s.addEventListener('change', () => {
        const i = parseInt(s.dataset.pdfResp, 10);
        this._pdfPreguntas[i].correcta = s.value;
        this.mostrarRevisionPDF();
      });
    });

    modal.classList.remove('hidden');
    this.actualizarBotonPDF();
  },

  actualizarBotonPDF() {
    const lista = (this._pdfPreguntas || []).filter((p) => p.incluir !== false && p.correcta);
    const btn = document.getElementById('btn-guardar-pdf');
    btn.disabled = lista.length === 0;
    btn.textContent = 'Guardar ' + lista.length + ' preguntas';
  },

  guardarBancoPDF() {
    const titulo = (document.getElementById('pdf-titulo').value || '').trim() || 'Examen importado';
    const fuente = (document.getElementById('pdf-fuente').value === 'oficial') ? 'oficial' : 'preparador';
    const bloque = document.getElementById('pdf-bloque').value || 'test';
    const lista = (this._pdfPreguntas || []).filter((p) => p.incluir !== false && p.correcta);
    if (!lista.length) { this.toast('No hay preguntas con respuesta marcada'); return; }
    const banco = {
      id: 'pdf-' + Date.now(),
      titulo,
      convocatoria: fuente === 'oficial' ? 'Examen oficial' : 'Material del preparador',
      examen: 'Importado desde PDF',
      fecha: new Date().toISOString().slice(0, 10),
      fuente,
      bloque,
      preguntas: lista.map((p, i) => ({
        n: i + 1,
        enunciado: p.enunciado,
        opciones: p.opciones,
        correcta: p.correcta,
        fuente,
        bloque,
        justificacion: '',
        base: ''
      }))
    };
    const casoTxt = ((document.getElementById('pdf-caso') || {}).value || '').trim();
    if (casoTxt) banco.caso = casoTxt;
    const imp = this.dget('bancos', []) || [];
    const idx = imp.findIndex((b) => b.id === banco.id);
    if (idx >= 0) imp[idx] = banco; else imp.push(banco);
    this.dset('bancos', imp);

    const base = Array.isArray(window.BANCOS) ? window.BANCOS : [];
    const vistos = new Set();
    this.bancos = base.concat(imp).filter((b) => {
      if (!b || !b.id || !Array.isArray(b.preguntas)) return false;
      if (vistos.has(b.id)) return false;
      vistos.add(b.id); return true;
    });
    this.banco = this.banco || banco;

    document.getElementById('modal-pdf').classList.add('hidden');
    this._pdfPreguntas = null;
    this.pintarInicio();
    this.pintarStats();
    this.pintarChipsFuente();
    this.pushSync();
    this.toast('Añadido "' + titulo + '": ' + lista.length + ' preguntas');
  },

  cerrarModalPDF() {
    document.getElementById('modal-pdf').classList.add('hidden');
    this._pdfPreguntas = null;
  },

  /* ================= MemorIA (repaso diario) =================
     Entra sola al tercer fallo o a mano con el boton ★.
     Solo sale cuando se acierta 5 dias seguidos. */

  hoyISO(d) {
    const x = d ? new Date(d) : new Date();
    const p = (n) => (n < 10 ? '0' : '') + n;
    return x.getFullYear() + '-' + p(x.getMonth() + 1) + '-' + p(x.getDate());
  },

  ayerISO() {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return this.hoyISO(d);
  },

  cargarMemoria() {
    if (!this.mem) this.mem = this.dget('memoria', {}) || {};
    return this.mem;
  },

  guardarMemoria() { this.dset('memoria', this.mem || {}); },

  enMemoria(clave) { return !!(this.cargarMemoria()[clave]); },

  memorizar(p, origen) {
    const k = this.clave(p);
    const mem = this.cargarMemoria();
    if (mem[k]) return false;
    mem[k] = {
      clave: k,
      banco: p._banco || (this.banco ? this.banco.id : ''),
      n: p.n,
      enunciado: p.enunciado,
      opciones: p.opciones,
      correcta: p.correcta,
      fuente: p.fuente || 'oficial',
      justificacion: p.justificacion || '',
      base: p.base || '',
      bloque: p.bloque || '',
      alta: new Date().toISOString(),
      origen: origen || 'manual',
      racha: 0,
      ultimoDia: '',
      fallos: 1,
      dominada: false
    };
    this.guardarMemoria();
    this.pintarMemoria();
    return true;
  },

  quitarMemoria(clave) {
    const mem = this.cargarMemoria();
    if (!mem[clave]) return;
    delete mem[clave];
    this.guardarMemoria();
    this.pintarMemoria();
  },

  /* Una pregunta esta pendiente si no esta dominada y no se ha repasado hoy. */
  pendienteHoy(m) {
    if (!m || m.dominada) return false;
    return m.ultimoDia !== this.hoyISO();
  },

  pendientesHoy() {
    const mem = this.cargarMemoria();
    return Object.keys(mem).map((k) => mem[k]).filter((m) => this.pendienteHoy(m));
  },

  registrarRepaso(clave, acierto) {
    const mem = this.cargarMemoria();
    const m = mem[clave];
    if (!m || m.dominada) return;
    const hoy = this.hoyISO();
    if (m.ultimoDia === hoy) return; // ya contabilizada hoy

    if (acierto) {
      /* Opcion B: dias ACUMULADOS con acierto, no consecutivos.
         Antes exigia que el ultimo dia fuera ayer, asi que saltarse un dia
         devolvia la racha a 1 y nunca se pasaba de 1/5. */
      m.racha = (m.racha || 0) + 1;
      m.ultimoDia = hoy;
      m.ultimoAcierto = hoy;
      if (m.racha >= 5) {
        m.dominada = true;
        m.fechaDominada = hoy;
      }
    } else {
      m.racha = 0;
      m.ultimoDia = hoy;
      m.fallos = (m.fallos || 0) + 1;
    }
    this.guardarMemoria();
  },

  memoriaActual() {
    const s = this.sesion;
    if (!s) return null;
    const p = s.preguntas[s.idx];
    if (!p) return null;
    return this.cargarMemoria()[this.clave(p)] || null;
  },

  memorizarActual() {
    const s = this.sesion;
    if (!s) return;
    const p = s.preguntas[s.idx];
    if (!p) return;
    const k = this.clave(p);
    if (this.enMemoria(k)) {
      this.quitarMemoria(k);
      this.toast('Quitada de MemorIA');
    } else {
      this.memorizar(p, 'manual');
      this.toast('Añadida a MemorIA');
    }
    this.pintarBotonMemorizar();
  },

  /* ================= palabras trampa =================
     Palabras que cambian el sentido de una opcion ("siempre", "nunca",
     "solo", "salvo"...). El boton las resalta mientras se hace el test. */

  TRAMPAS: [
    'exclusivamente', 'únicamente', 'unicamente', 'solamente', 'sólo', 'solo',
    'siempre y cuando', 'siempre que', 'siempre', 'jamás', 'jamas', 'nunca',
    'salvo', 'excepto', 'exceptuando', 'salvando',
    'ninguno', 'ninguna', 'ningún', 'ningun', 'nadie',
    'todos', 'todas', 'todo', 'toda',
    'cualquiera', 'cualquier', 'alguno', 'alguna', 'algún', 'algun',
    'en todo caso', 'a partir de', 'antes de', 'después de', 'despues de',
    'más', 'mas', 'menos', 'no', 'sí', 'si'
  ],

  resaltarTrampas(txt) {
    const s = String(txt || '');
    if (!s) return s;
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const lista = this.TRAMPAS.slice().sort((a, b) => b.length - a.length).map(esc);
    /* Sin \b: en castellano falla con tildes. Exigimos que la palabra no
       este pegada a otra letra o numero, para no romper "nombre" por "no". */
    const letra = '0-9A-Za-zÁÉÍÓÚÜÑáéíóúüñ';
    const rx = new RegExp('(^|[^' + letra + '])(' + lista.join('|') +
      ')(?![' + letra + '])', 'gi');
    return s.replace(rx, (m, pre, w) => pre + '<span class="trampa">' + w + '</span>');
  },

  toggleTrampas() {
    this.ajustes.trampas = !this.ajustes.trampas;
    this.dset('ajustes', this.ajustes);
    this.pintarBotonTrampas();
    if (this.sesion) this.pintarPregunta();
    this.toast(this.ajustes.trampas ? 'Palabras trampa resaltadas' : 'Resaltado desactivado');
  },

  /* ===== dudas: marcar una pregunta sin dejarla en blanco ===== */

  nDudas() {
    const s = this.sesion;
    return s ? Object.keys(s.dudas || {}).length : 0;
  },

  esDuda(i) {
    const s = this.sesion;
    return !!(s && s.dudas && s.dudas[i]);
  },

  toggleDuda() {
    const s = this.sesion;
    if (!s) return;
    s.dudas = s.dudas || {};
    if (s.dudas[s.idx]) delete s.dudas[s.idx];
    else s.dudas[s.idx] = true;
    this.guardarSesion();
    this.pintarPregunta();
    this.toast(s.dudas[s.idx] ? 'Marcada con duda' : 'Duda quitada');
  },

  pintarBotonDuda() {
    const b = document.getElementById('btn-duda');
    if (!b) return;
    const s = this.sesion;
    const n = this.nDudas();
    const marcada = this.esDuda(s ? s.idx : -1);
    b.classList.toggle('activa', marcada);
    b.textContent = '🟡 ' + (marcada ? 'Duda ✓' : 'Duda') + (n ? ' · ' + n : '');
    b.title = marcada
      ? 'Quitar la marca de duda'
      : 'Marcar esta pregunta como dudosa (no la deja en blanco)';
  },

  pintarBotonTrampas() {
    const b = document.getElementById('btn-trampas');
    if (!b) return;
    b.classList.toggle('activa', !!this.ajustes.trampas);
    b.textContent = this.ajustes.trampas ? '🔍 Trampas ON' : '🔍 Trampas';
  },

  pintarBotonMemorizar() {
    const btn = document.getElementById('btn-memorizar');
    if (!btn) return;
    const m = this.memoriaActual();
    if (m) {
      btn.classList.add('activa');
      btn.textContent = m.dominada
        ? '★ Dominada'
        : ('★ MemorIA ' + (m.racha || 0) + '/5 días' +
           (m.ultimoDia === this.hoyISO() ? ' · hoy' : ''));
      btn.title = m.dominada
        ? 'Pregunta dominada: ya no vuelve a MemorIA'
        : 'Un dia acertado suma 1. Un fallo vuelve a 0. Te faltan ' +
          (5 - (m.racha || 0)) + ' días.';
    } else {
      btn.classList.remove('activa');
      btn.textContent = '★ MemorIA';
    }
  },

  setMemFiltro(f) {
    this._memFiltro = f || 'hoy';
    this.$$('#memoria-filtros [data-mem]').forEach((b) => b.classList.toggle('on', b.dataset.mem === this._memFiltro));
    this.pintarMemoria();
  },

  pintarMemoria() {
    const mem = this.cargarMemoria();
    const todas = Object.keys(mem).map((k) => mem[k]);
    const pend = todas.filter((m) => this.pendienteHoy(m));
    const dominadas = todas.filter((m) => m.dominada);
    const enRacha = todas.filter((m) => !m.dominada && (m.racha || 0) > 0);

    const cont = document.getElementById('memoria-contadores');
    if (cont) {
      cont.innerHTML =
        this.mini(pend.length, 'Para hoy', pend.length ? 'mal' : '') +
        this.mini(enRacha.length, 'En racha') +
        this.mini(dominadas.length, 'Dominadas', dominadas.length ? 'ok' : '') +
        this.mini(todas.length, 'En total');
    }

    const btn = document.getElementById('btn-memoria-repasar');
    if (btn) {
      btn.disabled = pend.length === 0;
      btn.textContent = pend.length
        ? 'Repasar ahora (' + pend.length + ')'
        : 'No hay nada para hoy';
    }

    const el = document.getElementById('memoria-lista');
    if (!el) return;
    const f = this._memFiltro || 'hoy';
    let lista = todas;
    if (f === 'hoy') lista = pend;
    else if (f === 'dominadas') lista = dominadas;
    lista = lista.slice().sort((a, b) => (b.alta || '').localeCompare(a.alta || ''));

    if (!lista.length) {
      el.innerHTML = '<div class="mem-vacio">' +
        (f === 'hoy' ? 'Nada que repasar hoy. Vuelve mañana.' :
         f === 'dominadas' ? 'Todavía no has dominado ninguna.' :
         'MemorIA está vacía. Las preguntas entran al tercer fallo.') +
        '</div>';
      return;
    }

    el.innerHTML = lista.map((m) => {
      const racha = (m.racha || 0);
      const dias = [0, 1, 2, 3, 4].map((i) =>
        '<i class="mem-dia' + (i < racha ? ' on' : '') + '"></i>').join('');
      const badge = m.dominada
        ? '<span class="mem-badge dom">Dominada</span>'
        : '<span class="mem-badge ' + (m.origen === 'auto' ? 'auto' : 'manual') + '">' +
          (m.origen === 'auto' ? '3 fallos' : 'Manual') + '</span>';
      const estado = m.dominada
        ? 'Fuera de MemorIA desde el ' + (m.fechaDominada || '—')
        : (this.pendienteHoy(m) ? 'Toca repasar hoy' : 'Repasada hoy');
      return '<div class="mem-item">' +
        '<div class="mem-item-cab">' +
          badge + '<span>' + this.esc(estado) + '</span>' +
          '<span class="mem-racha">' + dias + '<b class="mem-racha-tx">' + racha + '/5</b></span>' +
        '</div>' +
        '<div class="mem-item-enun">' + this.esc(m.enunciado) + '</div>' +
        '<div class="card-meta">Pregunta ' + m.n + ' · ' + this.esc(m.base || 'Sin base legal') +
          ' · fallos acumulados: ' + (m.fallos || 0) + '</div>' +
      '</div>';
    }).join('');
  },

  empezarFalladasInicio() {
    const base = this.fallosDeBanco();
    if (!base.length) { this.toast('No tienes fallos pendientes'); return; }
    const inp = document.getElementById('inicio-n-falladas');
    const pedidas = Math.max(1, parseInt(inp ? inp.value : 25, 10) || 25);
    const n = Math.min(pedidas, base.length);
    const lista = (this.ajustes.barajar ? this.barajar(base) : base.slice()).slice(0, n);
    this.iniciarConLista(lista, 'Repaso de falladas');
  },

  empezarMemoria() {
    const pend = this.pendientesHoy();
    if (!pend.length) { this.toast('No hay preguntas para repasar hoy'); return; }
    const lista = pend.map((m) => ({
      n: m.n,
      _banco: m.banco,
      ejercicio: 1,
      bloque: m.bloque || '',
      enunciado: m.enunciado,
      opciones: m.opciones,
      correcta: m.correcta,
      reserva: false,
      fuente: m.fuente || 'oficial',
      justificacion: m.justificacion || '',
      base: m.base || ''
    }));

    this.sesion = {
      bancoId: this.banco ? this.banco.id : (lista[0]._banco || ''),
      modo: 'memoria',
      titulo: 'MemorIA · repaso del ' + this.hoyISO(),
      examenId: null,
      preguntas: lista,
      respuestas: {},
      corregidas: {},
      contadas: {},
      descartadas: {},
      dudas: {},
      idx: 0,
      inicio: Date.now(),
      fin: null,
      minutos: 0,
      penal: 0,
      correccionInmediata: true,   // en MemorIA siempre corrige al momento
      tiempo: 0
    };
    this._irRunner = true;
    this.guardarSesion();
    this.arrancarCrono();
    this.pintarPregunta();
    this.mostrarTab('tab-test');
    this.pintarSegModo();
  },

  /* ================= avisos de versión e instalación ================= */

  vigilarActualizaciones() {
    if (!('serviceWorker' in navigator)) return;
    const mostrar = () => {
      const b = document.getElementById('banner-update');
      if (b) b.classList.remove('hidden');
    };
    navigator.serviceWorker.getRegistration().then((reg) => {
      if (!reg) return;
      if (reg.waiting) mostrar();
      reg.addEventListener('updatefound', () => {
        const nuevo = reg.installing;
        if (!nuevo) return;
        nuevo.addEventListener('statechange', () => {
          if (nuevo.state === 'installed' && navigator.serviceWorker.controller) mostrar();
        });
      });
    }).catch(() => {});
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      navigator.serviceWorker.getRegistration()
        .then((r) => r && r.update().catch(() => {}))
        .catch(() => {});
    });
  },

  prepararInstalacion() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this._installEvt = e;
      let oculto = false;
      try { oculto = !!localStorage.getItem('testjusticia:install-oculto'); } catch (err) {}
      const b = document.getElementById('banner-install');
      if (b && !oculto) b.classList.remove('hidden');
    });
  },

  instalar() {
    const e = this._installEvt;
    const b = document.getElementById('banner-install');
    if (!e) {
      this.toast('Usa el menú del navegador → «Añadir a pantalla de inicio»');
      return;
    }
    e.prompt();
    if (e.userChoice) {
      e.userChoice.then(() => {
        this._installEvt = null;
        if (b) b.classList.add('hidden');
      }).catch(() => {});
    }
  },

  cerrarBannerInstall() {
    const b = document.getElementById('banner-install');
    if (b) b.classList.add('hidden');
    try { localStorage.setItem('testjusticia:install-oculto', '1'); } catch (e) {}
  },

  /* ================= atajos de teclado =================
     Flecha derecha: siguiente · Flecha izquierda: anterior
     1/2/3/4: opciones A/B/C/D · B: dejar en blanco */

  atajosTeclado(e) {
    if (!this.sesion || this._vistaTest !== 'runner') return;
    const t = e.target;
    if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === 'ArrowRight') { e.preventDefault(); this.siguiente(); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); this.anterior(); return; }
    if (e.key === 'b' || e.key === 'B') { e.preventDefault(); this.blanco(); return; }

    const n = parseInt(e.key, 10);
    if (!isNaN(n) && n >= 1 && n <= 4) {
      e.preventDefault();
      this.responder(['a', 'b', 'c', 'd'][n - 1]);
    }
  },

  _irAPrimeraBlanca() {
    const s = this.sesion;
    if (!s) return;
    const i = s.preguntas.findIndex((p, idx) =>
      s.respuestas[idx] === undefined || s.respuestas[idx] === '');
    if (i >= 0) this.irA(i);
  },

  exportar() {
    const datos = {
      app: 'TestJusticia',
      version: 1,
      exportado: new Date().toISOString(),
      ajustes: this.ajustes,
      historial: this.historial,
      porPregunta: this.porPregunta,
      fallos: this.fallos,
      memoria: this.dget('memoria', {}) || {},
      bancos: this.dget('bancos', []) || []
    };
    const txt = JSON.stringify(datos, null, 2);
    try {
      const blob = new Blob([txt], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'testjusticia-progreso-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      this.toast('Progreso exportado');
    } catch (e) {
      console.error(e);
      this.toast('No se pudo exportar el fichero');
    }
  },

  importar(event) {
    const f = event.target.files && event.target.files[0];
    if (!f) return;
    const lector = new FileReader();
    lector.onload = () => {
      try {
        const d = JSON.parse(lector.result);

        if (Array.isArray(d)) {
          // importación de un BANCO de preguntas
          const imp = this.dget('bancos', []) || [];
          d.forEach((b) => {
            if (b && b.id && Array.isArray(b.preguntas)) {
              const i = imp.findIndex((x) => x.id === b.id);
              if (i >= 0) imp[i] = b; else imp.push(b);
            }
          });
          this.dset('bancos', imp);
          const base = Array.isArray(window.BANCOS) ? window.BANCOS : [];
          const vistos = new Set();
          this.bancos = base.concat(imp).filter((b) => {
            if (!b || !b.id || vistos.has(b.id)) return false;
            vistos.add(b.id); return true;
          });
          this.banco = this.bancos[this.bancos.length - 1] || this.banco;
          this.pintarInicio();
          this.pintarStats();
          this.toast('Banco importado: ' + (this.banco ? this.banco.titulo : ''));
          return;
        }

        if (d.historial) this.historial = d.historial;
        if (d.porPregunta) this.porPregunta = d.porPregunta;
        if (d.fallos) this.fallos = d.fallos;
        if (d.memoria) { this.dset('memoria', d.memoria); this.mem = d.memoria; }
        if (d.ajustes) this.ajustes = Object.assign({}, AJUSTES_DEF, d.ajustes);
        if (Array.isArray(d.bancos)) this.dset('bancos', d.bancos);

        this.dset('historial', this.historial);
        this.dset('porPregunta', this.porPregunta);
        this.dset('fallos', this.fallos);
        this.dset('ajustes', this.ajustes);

        this.leerAjustesUI();
        this.pintarInicio();
        this.pintarStats();
        this.toast('Progreso importado');
      } catch (e) {
        console.error(e);
        this.toast('Fichero no válido');
      }
      event.target.value = '';
    };
    lector.readAsText(f);
  },

  reset() {
    this.confirmar(
      '¿Borrar TODO el progreso de esta cuenta (tests, estadísticas y fallos)? Esta acción no se puede deshacer.',
      'Borrar progreso',
      () => this._reset(),
      null, 'Borrar todo', 'Cancelar'
    );
  },

  _reset() {
    const bancosImp = this.dget('bancos', []) || [];
    this.dborrarTodo();
    if (bancosImp.length) this.dset('bancos', bancosImp);
    this.historial = [];
    this.porPregunta = {};
    this.fallos = [];
    this.examenesHechos = {};
    this.sesion = null;
    this.mem = {};
    this.ddel('memoria');
    this.cfg = { n: 25, min: 0, conjunto: 'todas' };
    clearInterval(this._timer);
    this.pintarInicio();
    this.pintarStats();
    this.vistaTest('portada');
    this.toast('Progreso borrado');
  }
};

/* Expuesto para depuracion y pruebas automatizadas. */
window.App = App;

document.addEventListener('DOMContentLoaded', () => {
  try { App.init(); } catch (e) { console.error('init', e); }
});
