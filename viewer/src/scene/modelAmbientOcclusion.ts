import {
  Box3,
  HalfFloatType,
  Vector3,
  type Object3D,
  type PerspectiveCamera,
  type Scene,
  WebGLRenderTarget,
  type WebGLRenderer,
} from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";

/** True for an object inside an IFC model group, or the group itself. */
function inModel(object: Object3D): boolean {
  for (let node: Object3D | null = object; node; node = node.parent) {
    if (node.userData.ifcModel) return true;
  }
  return false;
}

/**
 * Ambient occlusion that only the IFC models cast and receive.
 *
 * The pass reads a depth and normal image of the scene. The viewer draws
 * translucent boxes, markers, and plan sheets as well, and each of them would
 * darken whatever lies behind it as if it were a wall. So during that image
 * only the models are visible. The occlusion is then blended over the full
 * frame, where it only darkens pixels that a model covers.
 */
class ModelGtaoPass extends GTAOPass {
  private readonly hidden: Object3D[] = [];

  // The JavaScript of three 0.179 calls these two hooks by these names. The
  // type declarations name them differently, so they are not `override`.
  _overrideVisibility(): void {
    this.scene.traverse((object) => {
      const drawable =
        (object as { isMesh?: boolean }).isMesh ||
        (object as { isLine?: boolean }).isLine ||
        (object as { isPoints?: boolean }).isPoints ||
        (object as { isSprite?: boolean }).isSprite;
      if (!drawable || !object.visible) return;
      // Lines are edges. They have no surface to occlude with.
      if (inModel(object) && !(object as { isLine?: boolean }).isLine) return;
      object.visible = false;
      this.hidden.push(object);
    });
  }

  _restoreVisibility(): void {
    for (const object of this.hidden) object.visible = true;
    this.hidden.length = 0;
  }
}

/**
 * Renders the scene with ambient occlusion around the IFC models.
 *
 * The composer renders into a multisampled target, because a composer
 * otherwise loses the antialiasing of the canvas, and every edge of the
 * viewer would turn jagged.
 */
export class ModelAmbientOcclusion {
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly gtao: ModelGtaoPass;

  constructor(
    renderer: WebGLRenderer,
    scene: Scene,
    camera: PerspectiveCamera,
  ) {
    const target = new WebGLRenderTarget(1, 1, {
      type: HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(renderer, target);
    this.renderPass = new RenderPass(scene, camera);
    this.gtao = new ModelGtaoPass(scene, camera, 1, 1);
    this.gtao.updateGtaoMaterial({
      radius: 0.6,
      distanceExponent: 1.5,
      thickness: 1.5,
      scale: 1.2,
      samples: 16,
      distanceFallOff: 1,
      screenSpaceRadius: false,
    });
    this.gtao.blendIntensity = 0.9;
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.gtao);
    this.composer.addPass(new OutputPass());
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
  }

  /** Limits the effect to the space the models fill. */
  setBounds(bounds: Box3 | undefined): void {
    // `null` turns the clip box off. The declarations leave that out.
    this.gtao.setSceneClipBox((bounds ?? null) as Box3);
  }

  /**
   * Renders one frame.
   *
   * The viewer's camera spans a millimetre to a thousand kilometres, so it
   * can show a site and a screw. A depth buffer over that range has no
   * precision left at the distance of a building, and the occlusion turns to
   * noise. So the frame is drawn with a near and far plane fitted to the
   * models, and the camera gets its own planes back afterwards.
   */
  render(camera: PerspectiveCamera, bounds: Box3): void {
    const near = camera.near;
    const far = camera.far;
    const distance = bounds.distanceToPoint(camera.position);
    const reach = bounds.getSize(new Vector3()).length();
    camera.near = Math.max(0.05, distance * 0.25);
    camera.far = Math.max(camera.near * 10, distance + reach * 4);
    camera.updateProjectionMatrix();
    try {
      this.renderPass.camera = camera;
      this.gtao.camera = camera;
      this.composer.render();
    } finally {
      camera.near = near;
      camera.far = far;
      camera.updateProjectionMatrix();
    }
  }

  dispose(): void {
    this.gtao.dispose();
    this.composer.dispose();
  }
}
