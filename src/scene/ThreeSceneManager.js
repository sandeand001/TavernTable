/* eslint-disable prettier/prettier */
// ThreeSceneManager.js
// Clean implementation with camera mode toggles and debug overlay.

import { GRID_CONFIG } from '../config/GameConstants.js';

import { installLightingMethods } from './lighting/LightingSystem.js';
import { installGridOverlayMethods } from './grid/GridOverlay.js';
import { installCameraMethods } from './camera/CameraSystem.js';

import { logger, LOG_LEVEL, LOG_CATEGORY } from '../utils/logger/Logger.js';
import { errorHandler, ERROR_SEVERITY, ERROR_CATEGORY } from '../utils/error/ErrorHandler.js';

const METRICS_SAMPLE_INTERVAL_MS = 500;
const SLOW_FRAME_THRESHOLD_MS = 50;

export class ThreeSceneManager {
  // ── Constructor ───────────────────────────────────────────────────────────

  constructor(gameManager) {
    this.gameManager = gameManager;
    this.initialized = false;
    this.degraded = false;
    this.degradeReason = null;
    this.scene = null;
    this.camera = null;
    this._perspectiveCamera = null;
    this._orthographicCamera = null;
    this._topDownView = false;
    this._savedOrbitView = null;
    this.renderer = null;
    this.canvas = null;
    this._animationHandle = null;
    this._debugAnimationHandle = null;
    this._debugOverlayElement = null;
    this._boundMetricsVisibilityChange = null;
    this._animCallbacks = [];
    this._sunLight = null;
    this._sunTarget = null;
    this._sunOffset = { x: -12, y: 14, z: 10 };
    this._sunRadius = Math.hypot(this._sunOffset.x, this._sunOffset.z) || 1;
    this._sunAzimuthRad = Math.atan2(this._sunOffset.z, this._sunOffset.x);
    this._targetSunAzimuthRad = this._sunAzimuthRad;
    this._sunAzimuthOffsetDeg = -40;
    this._sunTimeMinutes = 720;
    this._sunMinElevation = 6;
    this._sunMaxElevation = 14;
    this._sunAnimActive = false;
    this._sunAnimFn = null;
    this._sunLastAnimTs = null;
    this._sunLerpTauMs = 220;
    this.brushOverlay = null;
    this._gridOverlayGroup = null;
    this._gridOverlayKey = null;
    this._gridOverlayLineOffset = null;
    this._gridOverlayBaseStyle = {
      fillColor: GRID_CONFIG.TILE_COLOR,
      fillAlpha: GRID_CONFIG.TILE_FILL_ALPHA,
      borderColor: GRID_CONFIG.TILE_BORDER_COLOR,
      borderAlpha: GRID_CONFIG.TILE_BORDER_ALPHA,
    };
    this._gridOverlayStyle = { ...this._gridOverlayBaseStyle };
    this._gridOverlayStyleStack = [];
    this._terrainMeshOpacity = 1;
    this._boundaryWallCutaway = null;
    this._ambientLight = null;
    this._hemisphereLight = null;
    this._timeOfDayProfile = null;
    this._sceneLightingBiome = null;
    this._undergroundLighting = false;
    this._terrainColorAttribute = null;
    this._terrainBaseColors = null;
    this._terrainColorGeometryId = null;
    this._placeablePool = null;
    this._colorCacheLinear = new Map();
    this._pendingLightingProfile = null;
    // User-facing toggles
    this.showBootstrapGrid = true;
    this._isoMode = false;
    this._isoYaw = Math.PI / 4; // default 45?? (diagonal)
    this._isoManualLock = false; // set true when user explicitly sets pitch so auto calibration won't override
    // Baseline seed pitch (kept stable so relative math does not drift when searching for a match).
    // This is NOT the final preset match pitch; the isometric camera preset will override with a calibrated value (currently 12.5??) BEFORE the first frustum lock capture.
    // Override the baseline (rarely needed) via: window.__TT_ISO_DEFAULT_PITCH_DEG = <number>
    const overrideDeg =
      (typeof window !== 'undefined' && window.__TT_ISO_DEFAULT_PITCH_DEG) || 20.5;
    // Calibrated preset pitch (deg) applied when iso mode is enabled;
    // can be overridden via window.__TT_ISO_PRESET_PITCH_DEG.
    // Reverted to classical isometric pitch (~35.264??) so that a single
    // tile step in +X / +Z projects to near-equal diagonals and vertical
    // compression matches 2D diamond (2:1 ratio).
    // If you previously relied on the steeper 52?? value, set:
    // window.__TT_ISO_PRESET_PITCH_DEG = 52 before enabling iso mode.
    this._isoPresetPitchDeg = 35.264389682754654; // atan(sin(45??)) in degrees
    this._isoPitch = (overrideDeg * Math.PI) / 180;
    // Simplified implementation: removed legacy vertical persistence, parity scaling, and frustum lock.
    // We keep a constant board-based frustum so pitch directly affects the vertical compression visually.
    // Camera focus in world space; null X/Z use the board centre.
    this._panCx = null;
    this._panCy = 0;
    this._panCz = null;
    // Shared zoom state: orthographic extents or perspective orbit distance.
    this._zoom = 1.0; // 1 == baseline
    this._minZoom = 0.35;
    this._maxZoom = 30.0;
    this._zoomEase = 0.18; // smoothing factor (0 == instant)
    this._targetZoom = this._zoom;
    // Metrics
    this._metrics = {
      startTime: null,
      frameCount: 0,
      accumulatedMs: 0,
      lastFrameTs: null,
      slowFrameCount: 0,
      longestFrameMs: 0,
    };
    this._frameSample = null;
    this._renderStatsSnapshot = null;
    this._renderStatsSnapshotAt = null;
    this._loggedFirstFrame = false;
    this._degradeNotified = false;
    this._graphicsInfo = {
      mode: 'not-initialized',
      api: 'WebGL 2',
      renderer: null,
      vendor: null,
      powerPreference: null,
      fallbackUsed: false,
    };
    try {
      if (typeof globalThis !== 'undefined' && globalThis.__TT_REGISTER_THREE__) {
        globalThis.__TT_REGISTER_THREE__(this);
      }
    } catch (_) {
      /* ignore */
    }
  }

  // ── Lifecycle ───────────────────────────────────────────────────────────

  async initialize(containerId = 'game-container') {
    if (this.initialized) return;
    this._testMode =
      (typeof globalThis !== 'undefined' &&
        globalThis.process &&
        globalThis.process.env &&
        globalThis.process.env.JEST_WORKER_ID != null) ||
      false;
    let three;
    try {
      three = await import('three');
    } catch (e) {
      this._handleDegraded('Three.js failed to load', { errorType: e?.constructor?.name });
      return;
    }

    // Expose namespace on instance so other systems (UI sliders, rebuilders) can reuse
    // the already imported Three module instead of doing additional dynamic imports.
    try {
      this.three = three;
    } catch (_) {
      /* ignore assignment failure */
    }

    try {
      if (!this._hasUsableWebGLContext()) {
        this._handleDegraded('WebGL not available in this environment', {
          reason: 'webgl_unavailable',
        });
        return;
      }

      this.scene = new three.Scene();

      // Ambient light (boosted vs earlier 0.6). Allow runtime override via window.__TT_AMBIENT_INTENSITY__.
      let ambient = null;
      try {
        const ambIntensity =
          (typeof window !== 'undefined' && window.__TT_AMBIENT_INTENSITY__) || 0.9;
        ambient = new three.AmbientLight(0xffffff, ambIntensity);
      } catch (_) {
        ambient = null;
      }
      if (!ambient) {
        try {
          ambient = new three.AmbientLight(0xffffff, 0.9);
        } catch (_) {
          ambient = null;
        }
      }
      if (ambient) {
        try {
          ambient.name = 'GlobalAmbientLight';
        } catch (_) {
          /* ignore */
        }
        this.scene.add(ambient);
        this._ambientLight = ambient;
      }

      // Soft hemisphere fill to reduce dark undertone (sky light + subtle ground bounce)
      let hemi = null;
      try {
        hemi = new three.HemisphereLight(0xf0f4ff, 0x3a2e1a, 0.55);
      } catch (_) {
        hemi = null;
      }
      if (hemi) {
        try {
          hemi.name = 'TerrainHemiFill';
        } catch (_) {
          /* ignore */
        }
        this.scene.add(hemi);
        this._hemisphereLight = hemi;
      }

      // Key directional (sun) light for crisp foliage shading. Shadows optional (default on).
      try {
        const sunIntensity = (typeof window !== 'undefined' && window.__TT_SUN_INTENSITY__) || 1.15;
        const sun = new three.DirectionalLight(0xfff2e0, sunIntensity);
        sun.position.set(this._sunOffset.x, this._sunOffset.y, this._sunOffset.z); // relative offset; recentered after scene init
        sun.name = 'SunKeyLight';
        const enableShadows =
          typeof window === 'undefined' || window.__TT_ENABLE_SHADOWS__ !== false;
        if (enableShadows) {
          sun.castShadow = true;
          // Shadow map tuned to board size later; initial conservative bounds.
          const sCam = sun.shadow.camera;
          const gridW = this.gameManager?.cols || 25;
          const gridH = this.gameManager?.rows || 25;
          // Use full dimension *0.75 to reduce clipping at edges while limiting wasted shadow space.
          const span = Math.max(gridW, gridH) * 0.75;
          sCam.left = -span;
          sCam.right = span;
          sCam.top = span;
          sCam.bottom = -span;
          sCam.near = 0.5;
          sCam.far = 90;
          // Nudge update for helper tools if any (no-op in production)
          sCam.updateProjectionMatrix?.();
          // Increase map size slightly for sharper mid-board shadows.
          sun.shadow.mapSize.set(1536, 1536);
          sun.shadow.bias = -0.0005;
          sun.shadow.normalBias = 0.005;
          try {
            if (!this.__loggedSunShadow) {
              this.__loggedSunShadow = true;
              // eslint-disable-next-line no-console
              if (!(typeof window !== 'undefined' && window.__TT_QUIET_LOGS__))
                console.info('[ThreeSceneManager] Sun shadow camera', {
                  span,
                  left: sCam.left,
                  right: sCam.right,
                  top: sCam.top,
                  bottom: sCam.bottom,
                  near: sCam.near,
                  far: sCam.far,
                  mapSize: sun.shadow.mapSize?.x,
                });
            }
          } catch (_) {
            /* ignore */
          }
        }
        this.scene.add(sun);
        try {
          const target = sun.target || new three.Object3D();
          const metrics = this._getBoardMetrics();
          if (metrics) {
            target.position.set(metrics.centerX, 0, metrics.centerZ);
          }
          if (!target.parent && this.scene && typeof this.scene.add === 'function') {
            this.scene.add(target);
          }
          this._sunTarget = target;
        } catch (_) {
          this._sunTarget = sun.target;
        }
        this._sunLight = sun;
        this._updateSunCoverage();
        this._ensureSunAnimator();
        this._applyStoredSunTime();
        this.setSceneLightingBiome(this.gameManager?.terrainEngine?.biomeKey ?? null);
      } catch (_) {
        /* ignore sun light */
      }
      this._rebuildGridOverlay();
      const initialGridVisible =
        typeof window !== 'undefined' &&
        typeof window.__TT_PENDING_BOOTSTRAP_GRID_VISIBLE === 'boolean'
          ? !!window.__TT_PENDING_BOOTSTRAP_GRID_VISIBLE
          : true;
      this.setBootstrapGridVisible(initialGridVisible);
      this._ensureBrushOverlay();

      // Camera
      const cols = this.gameManager?.cols || 25;
      const rows = this.gameManager?.rows || 25;
      const span = Math.max(cols, rows) * 0.6;
      const frustum = span;
      const aspect = 1; // resized later
      this.camera = new three.OrthographicCamera(
        -frustum * aspect,
        frustum * aspect,
        frustum,
        -frustum,
        -100,
        500
      );
      this.setTopDownView(this.gameManager?.getViewMode?.() === 'topdown');
      this._applyCameraBase({ cx: cols * 0.5, cz: rows * 0.5, span });

      // Canvas / renderer
      // Keep the fallback input surface so renderer recovery retains its event listeners.
      this.canvas ||= document.createElement('canvas');
      this.canvas.setAttribute('data-three', 'true');
      Object.assign(this.canvas.style, {
        position: 'absolute',
        top: '0',
        left: '0',
        pointerEvents: 'auto',
        zIndex: '0',
      });
      if (!this._testMode) {
        try {
          this.renderer = this._createRenderer(three);
        } catch (rendererError) {
          this._handleDegraded('Failed to create WebGL renderer', {
            reason: 'renderer_creation_failed',
            errorType: rendererError?.constructor?.name,
          });
          return;
        }
        try {
          if (typeof window === 'undefined' || window.__TT_ENABLE_SHADOWS__ !== false) {
            this.renderer.shadowMap.enabled = true;
            if (three.PCFSoftShadowMap) this.renderer.shadowMap.type = three.PCFSoftShadowMap;
            try {
              // Debug: log once to verify shadow system toggled
              if (!this.__loggedShadowInit) {
                this.__loggedShadowInit = true;
                // eslint-disable-next-line no-console
                if (!(typeof window !== 'undefined' && window.__TT_QUIET_LOGS__))
                  console.info('[ThreeSceneManager] ShadowMap enabled', {
                    type: this.renderer.shadowMap.type,
                  });
              }
            } catch (_) {
              /* ignore */
            }
          }
        } catch (_) {
          /* ignore shadow enabling */
        }
        // Ensure correct color management so vertex colors authored in sRGB space are displayed faithfully.
        try {
          if (three.ColorManagement) {
            three.ColorManagement.enabled = true; // r170 still allows explicit enable
          }
        } catch (_) {
          /* ignore color mgmt */
        }
        try {
          // r152+ uses outputColorSpace instead of deprecated outputEncoding
          if (this.renderer.outputColorSpace !== undefined && three.SRGBColorSpace) {
            this.renderer.outputColorSpace = three.SRGBColorSpace;
          }
        } catch (_) {
          /* ignore colorspace */
        }
        this.renderer.setPixelRatio(window.devicePixelRatio || 1);
        this._boundResize = () => this._resize();
        window.addEventListener('resize', this._boundResize);
        // Also debounce elevation parity sync so 3D height steps continue matching 2D pixel steps after viewport resize.
        try {
          if (!this._boundElevSync) {
            let t = null;
            this._boundElevSync = () => {
              if (t) clearTimeout(t);
              t = setTimeout(() => {
                try {
                  this.gameManager?.sync3DElevationScaling?.({ rebuild: false });
                } catch (_) {
                  /* ignore */
                }
              }, 120);
            };
            window.addEventListener('resize', this._boundElevSync);
          }
        } catch (_) {
          /* ignore elevation sync hook errors */
        }
      } else {
        this.renderer = {
          render: () => {},
          dispose: () => {},
          setPixelRatio: () => {},
          setSize: () => {},
        };
      }

      const container =
        (typeof document !== 'undefined' && document.getElementById(containerId)) || document.body;
      try {
        container.prepend && container.prepend(this.canvas);
      } catch (_) {
        /* ignore */
      }

      if (!this._testMode) this._resize();

      // Wheel (zoom) listener attached to container (fallback for legacy code paths)
      try {
        if (!this._wheelListener && container) {
          this._wheelListener = (e) => {
            if (e.defaultPrevented) return;
            try {
              const dy = e.deltaY;
              const step = Math.exp(0.2); // ~1.22 per wheel notch
              // Inverted semantics: larger this._zoom => closer (smaller frustum via 1/zoom)
              let next = this._targetZoom * (dy > 0 ? 1 / step : step);
              const minimum = this.getMinimumZoom?.() ?? this._minZoom;
              if (next < minimum) next = minimum;
              if (next > this._maxZoom) next = this._maxZoom;
              this._targetZoom = next;
              if (this._zoomEase === 0) {
                this._zoom = this._targetZoom;
                this.reframe();
              }
              e.preventDefault();
            } catch (_) {
              /* ignore wheel */
            }
          };
          container.addEventListener('wheel', this._wheelListener, { passive: false });
        }
      } catch (_) {
        /* ignore wheel attach */
      }

      this.initialized = true;
      if (!this._metrics.startTime) {
        this._metrics.startTime =
          (typeof performance !== 'undefined' && performance.now()) || Date.now();
      }
      if (!this._testMode) {
        this._loop();
      } else {
        try {
          this.renderer.render(this.scene, this.camera);
          this._metrics.frameCount += 1;
        } catch (_) {
          /* ignore */
        }
      }

      this._injectDebugOverlay();
    } catch (e) {
      this._handleDegraded(e?.message || 'Three.js initialization failed', {
        errorType: e?.constructor?.name,
      });
    }
  }

  // ── Public API ───────────────────────────────────────────────────────────

  ensureFallbackSurface() {
    if (!this.degraded) return;
    this._ensureDegradedPlaceholders();
  }

  addAnimationCallback(fn) {
    if (typeof fn !== 'function') return () => {};
    this._animCallbacks.push(fn);
    return () => this.removeAnimationCallback(fn);
  }

  removeAnimationCallback(fn) {
    this._animCallbacks = this._animCallbacks.filter((f) => f !== fn);
  }

  getRenderStats() {
    const { startTime, frameCount, accumulatedMs } = this._metrics;
    const avg = frameCount > 0 ? accumulatedMs / frameCount : 0;
    const sample = this._frameSample;
    const frameTiming = sample
      ? {
          framesPerSecond:
            sample.totalFrameMs > 0 ? (sample.intervalCount * 1000) / sample.totalFrameMs : null,
          averageFrameMs:
            sample.intervalCount > 0 ? sample.totalFrameMs / sample.intervalCount : null,
          peakFrameMs: sample.intervalCount > 0 ? sample.peakFrameMs : null,
          renderCpuMs: sample.renderMs / sample.frameCount,
          updateCpuMs: sample.updateMs / sample.frameCount,
        }
      : (this._renderStatsSnapshot?.frameTiming ?? {
          framesPerSecond: null,
          averageFrameMs: null,
          peakFrameMs: null,
          renderCpuMs: null,
          updateCpuMs: null,
        });
    const info = this.renderer?.info;
    const runtimeMetrics = typeof window !== 'undefined' ? window.__TT_METRICS__ : null;
    return {
      initialized: this.initialized,
      degraded: this.degraded,
      degradeReason: this.degradeReason,
      startTime,
      frameCount,
      averageFrameMs: Number.isFinite(avg) ? +avg.toFixed(3) : 0,
      frameTiming,
      slowFrameCount: this._metrics.slowFrameCount,
      longestFrameMs: this._metrics.longestFrameMs,
      render: {
        drawCalls: info?.render?.calls ?? null,
        triangles: info?.render?.triangles ?? null,
        geometries: info?.memory?.geometries ?? null,
        textures: info?.memory?.textures ?? null,
      },
      terrain: { lastRebuildMs: runtimeMetrics?.terrain?.lastRebuildMs ?? null },
      placeables: {
        groups: runtimeMetrics?.placeables?.groups ?? null,
        liveInstances: runtimeMetrics?.placeables?.liveInstances ?? null,
        lastResyncMs: runtimeMetrics?.placeables?.lastResyncMs ?? null,
      },
      graphics: { ...this._graphicsInfo },
    };
  }

  _updateRenderMetrics(timestamp) {
    const elapsed =
      this._renderStatsSnapshotAt === null ? Infinity : timestamp - this._renderStatsSnapshotAt;
    if (this._renderStatsSnapshot && elapsed >= 0 && elapsed < METRICS_SAMPLE_INTERVAL_MS) {
      return this._renderStatsSnapshot;
    }
    this._renderStatsSnapshot = this.getRenderStats();
    this._renderStatsSnapshotAt = timestamp;
    this._frameSample = null;
    if (typeof window !== 'undefined') {
      window.__TT_METRICS__ = window.__TT_METRICS__ || {};
      window.__TT_METRICS__.three = this._renderStatsSnapshot;
    }
    return this._renderStatsSnapshot;
  }

  getGraphicsStatus() {
    const labels = {
      'not-initialized': 'Not initialized',
      hardware: 'GPU',
      software: 'Software fallback',
      unverified: 'GPU requested (adapter unverified)',
      unavailable: 'WebGL 2 unavailable',
    };
    const { mode, renderer } = this._graphicsInfo;
    return `${labels[mode]}${renderer ? `: ${renderer}` : ''}`;
  }

  // ── Private Helpers ───────────────────────────────────────────────────────────

  _setGraphicsInfo(info) {
    this._graphicsInfo = info;
    const status =
      typeof document !== 'undefined' ? document.getElementById('graphics-status') : null;
    if (status) {
      status.textContent = this.getGraphicsStatus();
      status.dataset.mode = info.mode;
    }
  }

  _getPreferredWebGLContext(canvas) {
    const attributes = { alpha: true, antialias: true, powerPreference: 'high-performance' };
    const hardware = canvas.getContext('webgl2', {
      ...attributes,
      failIfMajorPerformanceCaveat: true,
    });
    if (hardware) return { context: hardware, fallbackUsed: false };
    return {
      context: canvas.getContext('webgl2', {
        ...attributes,
        failIfMajorPerformanceCaveat: false,
      }),
      fallbackUsed: true,
    };
  }

  _createRenderer(three) {
    this._clearGraphicsContextListeners();
    const { context, fallbackUsed } = this._getPreferredWebGLContext(this.canvas);
    if (!context) throw new Error('WebGL 2 is unavailable, including its software fallback');
    let renderer;
    try {
      // Supplying the context prevents Three.js from creating an unconfigured fallback probe.
      renderer = new three.WebGLRenderer({
        canvas: this.canvas,
        context,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch (error) {
      try {
        context.getExtension('WEBGL_lose_context')?.loseContext();
      } catch (cleanupError) {
        errorHandler.handle(cleanupError, ERROR_SEVERITY.WARNING, ERROR_CATEGORY.RENDERING, {
          context: 'ThreeSceneManager.releaseFailedContext',
        });
      }
      throw error;
    }
    this._updateGraphicsInfo(context, fallbackUsed);
    this._graphicsCanvas = this.canvas;
    this._boundGraphicsContextLost = () => {
      this._setGraphicsInfo({
        ...this._graphicsInfo,
        mode: 'unavailable',
        renderer: null,
        vendor: null,
      });
      errorHandler.handle(
        new Error('Graphics context lost; waiting for the browser to restore rendering'),
        ERROR_SEVERITY.WARNING,
        ERROR_CATEGORY.RENDERING,
        { context: 'ThreeSceneManager.contextLost' }
      );
    };
    this._boundGraphicsContextRestored = () =>
      this._updateGraphicsInfo(renderer.getContext(), fallbackUsed);
    this.canvas.addEventListener('webglcontextlost', this._boundGraphicsContextLost);
    this.canvas.addEventListener('webglcontextrestored', this._boundGraphicsContextRestored);
    return renderer;
  }

  _updateGraphicsInfo(context, fallbackUsed) {
    const debug = context.getExtension('WEBGL_debug_renderer_info');
    const name = context.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : context.RENDERER);
    const vendor = context.getParameter(debug ? debug.UNMASKED_VENDOR_WEBGL : context.VENDOR);
    const software =
      typeof name === 'string' &&
      /SwiftShader|llvmpipe|softpipe|Microsoft Basic Render Driver|\bWARP\b|software rasterizer/i.test(
        name
      );
    const verified =
      debug &&
      typeof name === 'string' &&
      name.length > 0 &&
      !/^(WebKit WebGL|unknown)$/i.test(name);
    this._setGraphicsInfo({
      mode: software ? 'software' : verified ? 'hardware' : 'unverified',
      api: 'WebGL 2',
      renderer: typeof name === 'string' ? name : null,
      vendor: typeof vendor === 'string' ? vendor : null,
      powerPreference: context.getContextAttributes()?.powerPreference ?? null,
      fallbackUsed: fallbackUsed || software,
    });
    logger.log(LOG_LEVEL.INFO, this.getGraphicsStatus(), LOG_CATEGORY.SYSTEM, {
      context: 'ThreeSceneManager.createRenderer',
      ...this._graphicsInfo,
    });
    if (software) {
      errorHandler.handle(
        new Error('Hardware graphics are unavailable in this browser; using software rendering'),
        ERROR_SEVERITY.WARNING,
        ERROR_CATEGORY.RENDERING,
        {
          context: 'ThreeSceneManager.createRenderer',
          renderer: this._graphicsInfo.renderer,
          suggestion:
            'Enable hardware acceleration in your browser or host. If the embedded browser restricts GPUs, open the game in a hardware-accelerated Chrome or Edge window.',
        }
      );
    }
  }

  _clearGraphicsContextListeners() {
    if (!this._graphicsCanvas) return;
    this._graphicsCanvas.removeEventListener('webglcontextlost', this._boundGraphicsContextLost);
    this._graphicsCanvas.removeEventListener(
      'webglcontextrestored',
      this._boundGraphicsContextRestored
    );
    this._graphicsCanvas = null;
    this._boundGraphicsContextLost = null;
    this._boundGraphicsContextRestored = null;
  }

  _hasUsableWebGLContext() {
    try {
      const isTestEnv =
        this?._testMode === true ||
        (typeof globalThis !== 'undefined' &&
          !!(globalThis.process?.env?.JEST_WORKER_ID ?? globalThis.process?.env?.TT_TEST_MODE));
      if (isTestEnv) {
        return true;
      }
      if (typeof document === 'undefined') return false;
      const canvas = document.createElement('canvas');
      const { context: gl } = this._getPreferredWebGLContext(canvas);
      if (gl && typeof gl.getExtension === 'function') {
        try {
          const lose = gl.getExtension('WEBGL_lose_context');
          lose?.loseContext?.();
        } catch (_) {
          /* ignore */
        }
      }
      return !!gl;
    } catch (_) {
      return false;
    }
  }

  _handleDegraded(message, extra = {}) {
    this._disposeDebugOverlay();
    this.degraded = true;
    if (message) {
      this.degradeReason = message;
    } else if (!this.degradeReason) {
      this.degradeReason = 'Three.js unavailable';
    }
    this.initialized = false;
    this._clearGraphicsContextListeners();
    this._setGraphicsInfo({
      ...this._graphicsInfo,
      mode: 'unavailable',
      renderer: null,
      vendor: null,
      powerPreference: null,
    });
    try {
      if (this._animationHandle) {
        try {
          cancelAnimationFrame(this._animationHandle);
        } catch (_) {
          /* ignore */
        }
      }
      this._animationHandle = null;
      if (this._boundResize && typeof window !== 'undefined') {
        window.removeEventListener('resize', this._boundResize);
      }
      this._boundResize = null;
      if (this._boundElevSync && typeof window !== 'undefined') {
        window.removeEventListener('resize', this._boundElevSync);
      }
      this._boundElevSync = null;
      this.scene = null;
      this.camera = null;
      if (this.renderer?.dispose) {
        try {
          this.renderer.dispose();
        } catch (_) {
          /* ignore */
        }
      }
      this.renderer = null;
      try {
        if (this.canvas?.parentNode) {
          this.canvas.parentNode.removeChild(this.canvas);
        }
      } catch (_) {
        /* ignore */
      }
      this.canvas = null;
    } catch (_) {
      /* ignore */
    }
    if (!this.scene) {
      this.scene = { children: [], isPlaceholderScene: true };
    }
    if (!this.camera) {
      this.camera = { isPlaceholderCamera: true };
    }
    try {
      logger.log(
        LOG_LEVEL.WARN,
        '3D renderer unavailable; continuing in 2D mode',
        LOG_CATEGORY.SYSTEM,
        {
          context: 'ThreeSceneManager.initialize',
          message: this.degradeReason,
          ...extra,
        }
      );
    } catch (_) {
      /* ignore */
    }
    try {
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        const detail = { reason: this.degradeReason, meta: { ...extra } };
        window.dispatchEvent(new CustomEvent('tt-hybrid-degraded', { detail }));
      }
    } catch (_) {
      /* ignore */
    }
    try {
      if (!this._degradeNotified && errorHandler) {
        errorHandler.handle(
          new Error(this.degradeReason),
          ERROR_SEVERITY.WARNING,
          ERROR_CATEGORY.RENDERING,
          {
            context: 'ThreeSceneManager.initialize',
            reason: this.degradeReason,
            suggestion:
              'Enable hardware acceleration (WebGL) in your browser settings to use the 3D renderer.',
          }
        );
        this._degradeNotified = true;
      }
    } catch (_) {
      /* ignore */
    }
    this._ensureDegradedPlaceholders();
  }

  _ensureDegradedPlaceholders() {
    const rect = (width = 1024, height = 768) => ({
      left: 0,
      top: 0,
      width,
      height,
      right: width,
      bottom: height,
    });

    try {
      const three = this.three;
      if (three) {
        if (!this.scene) {
          try {
            this.scene = new three.Scene();
          } catch (_) {
            this.scene = { isDegradedPlaceholder: true };
          }
        }
        if (!this.camera && three.OrthographicCamera) {
          try {
            const cols = this.gameManager?.cols || 25;
            const rows = this.gameManager?.rows || 25;
            const span = Math.max(cols, rows) * 0.6;
            const aspect = 1;
            this.camera = new three.OrthographicCamera(
              -span * aspect,
              span * aspect,
              span,
              -span,
              -100,
              500
            );
            this._applyCameraBase?.({ cx: cols * 0.5, cz: rows * 0.5, span });
          } catch (_) {
            this.camera = this.camera || { isDegradedPlaceholder: true };
          }
        }
      }
    } catch (_) {
      if (!this.scene) this.scene = { isDegradedPlaceholder: true };
      if (!this.camera) this.camera = { isDegradedPlaceholder: true };
    }

    if (!this.canvas) {
      if (typeof document !== 'undefined' && document.createElement) {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.width || 1024;
          canvas.height = canvas.height || 768;
          canvas.style = canvas.style || {};
          if (typeof canvas.getBoundingClientRect !== 'function') {
            canvas.getBoundingClientRect = () => rect(canvas.width, canvas.height);
          }
          this.canvas = canvas;
        } catch (_) {
          /* ignore */
        }
      }
      if (!this.canvas) {
        const width = 1024;
        const height = 768;
        this.canvas = {
          width,
          height,
          style: {},
          addEventListener: () => {},
          removeEventListener: () => {},
          getBoundingClientRect: () => rect(width, height),
        };
      }
    } else if (typeof this.canvas.getBoundingClientRect !== 'function') {
      const width = this.canvas.width || 1024;
      const height = this.canvas.height || 768;
      this.canvas.getBoundingClientRect = () => rect(width, height);
    }
  }

  _resize() {
    if (!this.renderer || !this.camera) return;
    const { width: w, height: h, renderWidth } = this._getCameraViewport();
    try {
      this.renderer.setSize(renderWidth, h, true);
    } catch (_) {
      /* noop */
    }
    // Delegate frustum recalculation to reframe() which accounts for iso mode + aspect ratio
    if (typeof this.reframe === 'function') {
      this.reframe();
    } else {
      const aspect = w / h;
      const cols = this.gameManager?.cols || 25;
      const rows = this.gameManager?.rows || 25;
      const span = Math.max(cols, rows) * 0.6;
      if (this.camera.isPerspectiveCamera) {
        this.camera.aspect = aspect;
      } else {
        this.camera.left = -span * aspect;
        this.camera.right = span * aspect;
        this.camera.top = span;
        this.camera.bottom = -span;
      }
      try {
        this.camera.updateProjectionMatrix();
      } catch (_) {
        /* noop */
      }
      this._updateSunCoverage();
    }
  }

  _getBoardMetrics() {
    try {
      const tileSize = this.gameManager?.spatial?.tileWorldSize || 1;
      const cols = Number.isFinite(this.gameManager?.cols) ? this.gameManager.cols : 25;
      const rows = Number.isFinite(this.gameManager?.rows) ? this.gameManager.rows : 25;
      const width = cols * tileSize;
      const depth = rows * tileSize;
      return {
        cols,
        rows,
        tileSize,
        centerX: width * 0.5,
        centerZ: depth * 0.5,
        halfWidth: width * 0.5,
        halfDepth: depth * 0.5,
        maxHalfSpan: Math.max(width, depth) * 0.5,
      };
    } catch (_) {
      return null;
    }
  }

  _computeTileHeights(cols, rows) {
    const total = cols * rows;
    const heights = new Float32Array(total);
    const gm = this.gameManager;
    const hasSampler = !!(gm && typeof gm.getTerrainHeight === 'function');
    const unitRaw = gm?.spatial?.elevationUnit;
    const elevationUnit = Number.isFinite(unitRaw) ? unitRaw : 0.5;

    let idx = 0;
    for (let gy = 0; gy < rows; gy += 1) {
      for (let gx = 0; gx < cols; gx += 1, idx += 1) {
        let heightLevel = 0;
        if (hasSampler) {
          try {
            const sample = gm.getTerrainHeight(gx, gy);
            if (Number.isFinite(sample)) heightLevel = sample;
          } catch (_) {
            /* ignore */
          }
        }
        heights[idx] = heightLevel * elevationUnit;
      }
    }

    return { heights, elevationUnit };
  }

  _updateSunCoverage() {
    const sun = this._sunLight;
    if (!sun || !this.scene) return;
    const metrics = this._getBoardMetrics();
    if (!metrics) return;
    this._rebuildGridOverlay(metrics);
    const { centerX, centerZ, halfWidth, halfDepth, maxHalfSpan } = metrics;
    try {
      const target = this._sunTarget || sun.target;
      if (target) {
        target.position.set(centerX, 0, centerZ);
        if (!target.parent && typeof this.scene.add === 'function') {
          this.scene.add(target);
        }
        target.updateMatrixWorld?.();
      }
    } catch (_) {
      /* ignore target failures */
    }
    try {
      if (sun.position) {
        sun.position.set(
          centerX + this._sunOffset.x,
          this._sunOffset.y,
          centerZ + this._sunOffset.z
        );
      }
    } catch (_) {
      /* ignore position failures */
    }
    try {
      const cam = sun.shadow?.camera;
      if (cam) {
        const padding = Math.max(halfWidth, halfDepth) * 0.35 + 2;
        const extent = Math.max(halfWidth, halfDepth) + padding;
        cam.left = -extent;
        cam.right = extent;
        cam.top = extent;
        cam.bottom = -extent;
        cam.near = Math.min(cam.near || 0.5, 0.5);
        const minFar = this._sunOffset.y + maxHalfSpan * 3 + 10;
        cam.far = Math.max(cam.far || 90, minFar);
        cam.updateProjectionMatrix?.();
        try {
          if (sun.shadow) sun.shadow.needsUpdate = true;
        } catch (_) {
          /* ignore */
        }
      }
    } catch (_) {
      /* ignore shadow failures */
    }
    try {
      sun.updateMatrixWorld?.();
    } catch (_) {
      /* ignore */
    }
  }

  _loop() {
    if (!this.renderer || !this.camera) return;
    if (typeof document !== 'undefined' && !this._boundMetricsVisibilityChange) {
      this._boundMetricsVisibilityChange = () => {
        this._metrics.lastFrameTs = null;
        this._frameSample = null;
      };
      document.addEventListener('visibilitychange', this._boundMetricsVisibilityChange);
    }
    const step = (ts) => {
      const frameStartedAt = performance.now();
      const visible = typeof document === 'undefined' || !document.hidden;
      const interval =
        visible && this._metrics.lastFrameTs !== null ? ts - this._metrics.lastFrameTs : null;
      // timing / frame metrics
      if (interval !== null && interval >= 0) {
        this._metrics.accumulatedMs += interval;
        this._metrics.longestFrameMs = Math.max(this._metrics.longestFrameMs, interval);
        if (interval > SLOW_FRAME_THRESHOLD_MS) this._metrics.slowFrameCount += 1;
      }
      this._metrics.lastFrameTs = visible ? ts : null;
      // zoom easing
      try {
        this._updateZoom(ts - (this._prevZoomTs || ts));
        this.syncPlayerCameraFollow();
      } catch (_) {
        /* noop */
      }
      this._prevZoomTs = ts;
      this._boundaryWallCutaway?.update(this.camera);
      // render
      const renderStartedAt = performance.now();
      try {
        this.renderer.render(this.scene, this.camera);
      } catch (_) {
        /* noop */
      }
      const renderFinishedAt = performance.now();
      // animation callbacks
      if (this._animCallbacks.length) {
        for (const fn of this._animCallbacks) {
          try {
            fn(ts);
          } catch (_) {
            /* noop */
          }
        }
      }
      if (visible) {
        const sample = (this._frameSample ||= {
          frameCount: 0,
          intervalCount: 0,
          totalFrameMs: 0,
          peakFrameMs: 0,
          renderMs: 0,
          updateMs: 0,
        });
        sample.frameCount += 1;
        if (interval !== null && interval >= 0) {
          sample.intervalCount += 1;
          sample.totalFrameMs += interval;
          sample.peakFrameMs = Math.max(sample.peakFrameMs, interval);
        }
        const renderMs = renderFinishedAt - renderStartedAt;
        sample.renderMs += renderMs;
        sample.updateMs += performance.now() - frameStartedAt - renderMs;
      }
      // metrics export
      this._metrics.frameCount += 1;
      if (!this._loggedFirstFrame && this._metrics.frameCount === 1) {
        this._loggedFirstFrame = true;
        try {
          if (!(typeof window !== 'undefined' && window.__TT_QUIET_LOGS__))
            console.info('[ThreeSceneManager] First frame rendered', {
              degraded: this.degraded,
              startTime: this._metrics.startTime,
            });
        } catch (_) {
          /* noop */
        }
      }
      this._updateRenderMetrics(ts);
      this._animationHandle = requestAnimationFrame(step);
    };
    this._animationHandle = requestAnimationFrame(step);
  }

  _injectDebugOverlay() {
    if (typeof document === 'undefined') return;
    if (document.getElementById('three-debug-overlay')) return;
    const container =
      this.canvas?.parentElement || document.getElementById('game-container') || document.body;
    const overlay = document.createElement('div');
    overlay.id = 'three-debug-overlay';
    overlay.setAttribute('role', 'region');
    overlay.setAttribute('aria-label', 'Live rendering diagnostics');
    Object.assign(overlay.style, {
      position: container === document.body ? 'fixed' : 'absolute',
      top: '52px',
      right: '6px',
      font: '12px monospace',
      lineHeight: '1.4',
      whiteSpace: 'pre-wrap',
      maxWidth: 'min(460px, calc(100% - 12px))',
      boxSizing: 'border-box',
      background: 'rgba(0,0,0,0.7)',
      color: '#fff',
      padding: '4px 6px',
      zIndex: '9999',
      pointerEvents: 'none',
    });
    container.appendChild(overlay);
    this._debugOverlayElement = overlay;
    const format = (value, digits = 1) => (Number.isFinite(value) ? value.toFixed(digits) : '--');
    let displayedStats = null;
    const updateOverlay = (ts) => {
      if (!this.initialized) return;
      const stats = this._updateRenderMetrics(ts);
      if (stats !== displayedStats) {
        const timing = stats.frameTiming;
        overlay.textContent = [
          `3D frames:${stats.frameCount} | ${format(timing.framesPerSecond, 0)} FPS | graphics:${stats.graphics.mode}`,
          `Frame avg:${format(timing.averageFrameMs)}ms peak:${format(timing.peakFrameMs)}ms | >50ms:${stats.slowFrameCount} worst:${format(stats.longestFrameMs)}ms`,
          `CPU render:${format(timing.renderCpuMs)}ms update:${format(timing.updateCpuMs)}ms`,
          `Draws:${format(stats.render.drawCalls, 0)} triangles:${format(stats.render.triangles, 0)} | geometries:${format(stats.render.geometries, 0)} textures:${format(stats.render.textures, 0)}`,
          `Scenery groups:${format(stats.placeables.groups, 0)} instances:${format(stats.placeables.liveInstances, 0)}`,
          `Last terrain rebuild:${format(stats.terrain.lastRebuildMs)}ms | scenery sync:${format(stats.placeables.lastResyncMs)}ms`,
        ].join('\n');
        displayedStats = stats;
      }
      this._debugAnimationHandle = requestAnimationFrame(updateOverlay);
    };
    this._debugAnimationHandle = requestAnimationFrame(updateOverlay);
  }

  _disposeDebugOverlay() {
    if (this._debugAnimationHandle !== null) cancelAnimationFrame(this._debugAnimationHandle);
    this._debugAnimationHandle = null;
    this._debugOverlayElement?.remove();
    this._debugOverlayElement = null;
  }

  // ── Cleanup ───────────────────────────────────────────────────────────

  dispose() {
    this.disposeLocalLighting();
    this._disposeDebugOverlay();
    if (this._boundMetricsVisibilityChange) {
      document.removeEventListener('visibilitychange', this._boundMetricsVisibilityChange);
      this._boundMetricsVisibilityChange = null;
    }
    this._clearGraphicsContextListeners();
    this.gameManager?.token3DAdapter?.disposeTacticalTokens?.();
    this.gameManager?.token3DAdapter?.disposeStatusBadges?.();
    try {
      if (this._animationHandle) cancelAnimationFrame(this._animationHandle);
    } catch (_) {
      /* ignore */
    }
    try {
      if (this._boundResize) window.removeEventListener('resize', this._boundResize);
    } catch (_) {
      /* ignore */
    }
    try {
      if (this._gridOverlayGroup) {
        while (this._gridOverlayGroup.children.length) {
          const child = this._gridOverlayGroup.children.pop();
          try {
            child?.geometry?.dispose?.();
          } catch (_) {
            /* ignore */
          }
          try {
            if (Array.isArray(child?.material)) {
              for (const mat of child.material) mat?.dispose?.();
            } else {
              child?.material?.dispose?.();
            }
          } catch (_) {
            /* ignore */
          }
        }
        if (this._gridOverlayGroup.parent) {
          this._gridOverlayGroup.parent.remove(this._gridOverlayGroup);
        }
      }
    } catch (_) {
      /* ignore */
    }
    try {
      this.brushOverlay?.dispose?.();
    } catch (_) {
      /* ignore */
    }
    this.brushOverlay = null;
    this._gridOverlayGroup = null;
    this._gridOverlayKey = null;
    this._gridOverlayLineOffset = null;
    const caveClimbSurfaces = this.scene?.getObjectByName?.('HearthfoldCaveClimbSurfaces');
    caveClimbSurfaces?.geometry?.dispose?.();
    caveClimbSurfaces?.material?.dispose?.();
    try {
      if (this.renderer) this.renderer.dispose();
    } catch (_) {
      /* ignore */
    }
    try {
      if (this.canvas && this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
    } catch (_) {
      /* ignore */
    }
    this._animationHandle = null;
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this._boundaryWallCutaway = null;
    this._perspectiveCamera = null;
    this._orthographicCamera = null;
    this._cameraRaycaster = null;
    this._cameraNdc = null;
    this._cameraGroundPlane = null;
    this.canvas = null;
    this.gameManager?.token3DAdapter?.disposeMovementRange?.();
    this.initialized = false;
    this._setGraphicsInfo({
      ...this._graphicsInfo,
      mode: 'not-initialized',
      renderer: null,
      vendor: null,
      powerPreference: null,
      fallbackUsed: false,
    });
  }
}

// Test environment hook: register instances for automatic cleanup if tracking enabled
try {
  if (typeof globalThis !== 'undefined' && !ThreeSceneManager.__TT_REGISTER_PATCHED__) {
    const origInit = ThreeSceneManager.prototype.initialize;
    ThreeSceneManager.prototype.initialize = async function patchedInitialize(...args) {
      const res = await origInit.apply(this, args);
      try {
        if (globalThis.__TT_REGISTER_THREE__) {
          globalThis.__TT_REGISTER_THREE__(this);
        }
      } catch (_) {
        /* ignore */
      }
      return res;
    };
    ThreeSceneManager.__TT_REGISTER_PATCHED__ = true;
  }
} catch (_) {
  /* ignore */
}

// Install mixin methods onto prototype.
installLightingMethods(ThreeSceneManager.prototype);
installGridOverlayMethods(ThreeSceneManager.prototype);
installCameraMethods(ThreeSceneManager.prototype);
