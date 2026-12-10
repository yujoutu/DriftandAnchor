import { Life } from "./life.js";
import { AsciiRenderer,                        } from "./renderer.js";
import { World,                } from "./world.js";

const STEP = 1 / 60;
const MAX_STEPS = 4;

                               
                                                                                       
                
                                        
                
                                                                                     
                
                                                                 
                    
                                                                                            
                  
                                                                              
                        
                                                                                                
                    
                                                                                       
                              
 

/**
 * Wires World + AsciiRenderer to a canvas: fixed-timestep loop, resize,
 * pointer input, pausing off-screen, and prefers-reduced-motion.
 */
export class OceanEngine {
           world       ;
           renderer               ;
          raf = 0;
          last = 0;
          acc = 0;
          visible = true;
          still         ;
          pointer         ;
          reducedMotion                ;
          resizeObserver                ;
          intersectionObserver                      ;
          disposed = false;

          canvas                   ;
  constructor(canvas                   , sharks              , options               = {}) {
    this.canvas = canvas;
    this.world = new World(sharks, options.fish, options.clearCentre ?? true, options.contain ?? false);
    this.renderer = new AsciiRenderer(canvas);
    this.renderer.setFontFamily(getComputedStyle(canvas).fontFamily);
    this.renderer.setTheme(options.theme ?? "dark");
    this.renderer.stage = options.stage ?? "full";
    if (options.life) this.renderer.life = new Life(options.life);
    this.still = options.still ?? false;
    this.pointer = options.pointer ?? true;
    this.reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.intersectionObserver = new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting;
      this.schedule();
    });
    this.intersectionObserver.observe(canvas);

    this.reducedMotion.addEventListener("change", this.onMotionPreference);
    if (this.pointer) {
      window.addEventListener("pointermove", this.onPointerMove, { passive: true });
      window.addEventListener("pointerdown", this.onPointerDown, { passive: true });
      document.documentElement.addEventListener("pointerleave", this.onPointerLeave);
      window.addEventListener("blur", this.onPointerLeave);
    }

    this.resize();
    // Canvas text can't trigger a webfont load; once the mono face is in, redraw.
    document.fonts?.load(`600 16px ${getComputedStyle(canvas).fontFamily}`).then(() => {
      if (!this.disposed && this.frozen) this.drawStill();
    });
    this.schedule();
  }

  destroy() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.intersectionObserver.disconnect();
    this.reducedMotion.removeEventListener("change", this.onMotionPreference);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerdown", this.onPointerDown);
    document.documentElement.removeEventListener("pointerleave", this.onPointerLeave);
    window.removeEventListener("blur", this.onPointerLeave);
  }

  /** A single frame instead of a loop: asked for, or the user's motion preference. */
          get frozen() {
    return this.still || this.reducedMotion.matches;
  }

          resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.resize(rect.width, rect.height, dpr);
    this.world.resize(rect.width, rect.height, this.renderer.cellWidth, this.renderer.cellHeight);
    if (this.frozen) this.drawStill();
  }

          schedule() {
    cancelAnimationFrame(this.raf);
    if (this.disposed || !this.visible || this.frozen) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

          frame = (now        ) => {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.acc += dt;
    let steps = 0;
    while (this.acc >= STEP && steps < MAX_STEPS) {
      this.world.step(STEP);
      this.acc -= STEP;
      steps++;
    }
    if (steps === MAX_STEPS) this.acc = 0;
    this.renderer.render(this.world, dt);
    this.raf = requestAnimationFrame(this.frame);
  };

  /** Let the ecosystem settle, then show a single frame. */
          drawStill() {
    if (this.world.time < 4) {
      for (let i = 0; i < 240; i++) this.world.step(STEP);
    }
    this.renderer.render(this.world, STEP);
  }

          onMotionPreference = () => {
    if (this.frozen) {
      cancelAnimationFrame(this.raf);
      this.drawStill();
    } else {
      this.schedule();
    }
  };

          toLocal(e              ) {
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const inside = x >= 0 && y >= 0 && x <= rect.width && y <= rect.height;
    return { x, y, inside };
  }

          onPointerMove = (e              ) => {
    const { x, y, inside } = this.toLocal(e);
    const p = this.world.pointer;
    p.x = x;
    p.y = y;
    p.active = inside && e.pointerType !== "touch";
  };

          onPointerDown = (e              ) => {
    const { x, y, inside } = this.toLocal(e);
    if (inside && !this.frozen) this.world.splash(x, y);
  };

          onPointerLeave = () => {
    this.world.pointer.active = false;
  };
}
