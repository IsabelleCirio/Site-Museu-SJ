'use client';

/**
 * src/components/ModelViewer.tsx
 *
 * Visualizador interativo de modelos 3D (.glb) com three.js, que já é uma
 * dependência do projeto. Funciona sem internet: não usa nenhum arquivo externo.
 * Arraste para girar, role para aproximar, botão direito (ou dois dedos) para mover.
 *
 * Modelos comprimidos com Draco (os .glb do museu) usam o decodificador local em
 * public/draco (copiado de node_modules/three/examples/jsm/libs/draco/gltf/).
 * Modelos com Meshopt ou texturas KTX2 ainda não são suportados.
 */
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

interface ModelViewerProps {
  /** Endereço do arquivo .glb (ex.: /media/modelos/abc-peca.glb) */
  src: string;
  title?: string;
}

// Traduz o erro do carregador para uma mensagem que ajude a achar o problema.
function descreverErro(err: unknown): string {
  const texto = err instanceof Error ? err.message : String(err);
  if (/404|not found/i.test(texto)) {
    return 'O arquivo do modelo 3D não foi encontrado no servidor.';
  }
  if (/draco/i.test(texto)) {
    return 'Não foi possível decodificar o modelo (Draco). Confira se a pasta public/draco existe.';
  }
  if (/meshopt/i.test(texto)) {
    return 'Este modelo usa compressão Meshopt, que o visualizador ainda não suporta.';
  }
  if (/ktx2|basisu/i.test(texto)) {
    return 'Este modelo usa texturas KTX2, que o visualizador ainda não suporta.';
  }
  return `Não foi possível carregar o modelo 3D. (${texto.slice(0, 140)})`;
}

export default function ModelViewer({ src, title }: ModelViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    setLoading(true);
    setError(null);
    setProgress(0);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setError('Seu navegador não conseguiu iniciar o visualizador 3D (WebGL).');
      setLoading(false);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf3f4f6);

    // Iluminação de estúdio embutida no three.js (não baixa nada).
    const pmrem = new THREE.PMREMGenerator(renderer);
    const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = environment;

    const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1000);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 1.5;
    // Para de girar sozinho assim que a pessoa interage.
    controls.addEventListener('start', () => {
      controls.autoRotate = false;
    });

    const resize = () => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (!width || !height) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    let disposed = false;

    // Decodificador Draco local (public/draco): não depende de internet.
    const draco = new DRACOLoader();
    draco.setDecoderPath('/draco/');
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);

    loader.load(
      src,
      (gltf) => {
        if (disposed) return;
        const model = gltf.scene;

        // Centraliza o modelo e enquadra a câmera conforme o tamanho dele.
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        model.position.sub(center);
        scene.add(model);

        const maxDim = Math.max(size.x, size.y, size.z) || 1;
        const fov = THREE.MathUtils.degToRad(camera.fov);
        const distance = (maxDim / 2 / Math.tan(fov / 2)) * 1.6;
        camera.position.set(distance * 0.6, distance * 0.4, distance);
        camera.near = maxDim / 100;
        camera.far = maxDim * 100;
        camera.updateProjectionMatrix();

        controls.target.set(0, 0, 0);
        controls.minDistance = maxDim * 0.3;
        controls.maxDistance = maxDim * 5;
        controls.update();

        setLoading(false);
      },
      (event) => {
        if (!disposed && event.lengthComputable) {
          setProgress(Math.round((event.loaded / event.total) * 100));
        }
      },
      (err) => {
        console.error('Erro ao carregar modelo 3D:', err);
        if (!disposed) {
          setError(descreverErro(err));
          setLoading(false);
        }
      },
    );

    let frame = 0;
    const animate = () => {
      frame = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      draco.dispose();

      // Libera a memória da placa de vídeo.
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        const materials = Array.isArray(mesh.material)
          ? mesh.material
          : [mesh.material];
        for (const material of materials) {
          for (const value of Object.values(material)) {
            if (value instanceof THREE.Texture) value.dispose();
          }
          material.dispose();
        }
      });
      environment.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [src]);

  return (
    <div className="space-y-2">
      <div className="relative h-96 w-full overflow-hidden rounded-lg border border-gray-200 bg-gray-100">
        <div
          ref={containerRef}
          className="absolute inset-0"
          role="img"
          aria-label={title ? `Modelo 3D de ${title}` : 'Modelo 3D'}
        />
        {loading && !error && (
          <div className="absolute inset-0 flex items-center justify-center bg-gray-100/90 text-sm text-gray-700">
            Carregando modelo 3D{progress > 0 ? ` (${progress}%)` : '…'}
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-red-600">
            {error}
          </div>
        )}
      </div>
      {!error && (
        <p className="text-xs text-gray-500">
          Arraste para girar e use a rolagem para aproximar.
        </p>
      )}
    </div>
  );
}