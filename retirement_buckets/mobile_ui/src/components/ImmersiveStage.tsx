import React, { useEffect, useState } from 'react'
import { CanvasAtmosphere } from './CanvasAtmosphere'
import type { AtmosphereType } from '../data/worldConfig'

interface ImmersiveStageProps {
  image: string
  fallbackGrad: string
  atmosphere: AtmosphereType
  dimmed?: boolean
  rocketIntensity?: number
}

/**
 * Full-bleed 100% viewport living cinema backdrop:
 * - Crossfades smoothly between Makoto Shinkai / Ghibli vertical artworks
 * - Applies subtle slow breathing Ken Burns camera motion
 * - Layers real-time 60fps HTML5 Canvas atmospheric particles & weather on top
 * - Adds tasteful editorial top & bottom edge scrims so middle artwork stays crystal clear
 */
export const ImmersiveStage: React.FC<ImmersiveStageProps> = ({
  image,
  fallbackGrad,
  atmosphere,
  dimmed = false,
  rocketIntensity = 1.0,
}) => {
  const [currentImg, setCurrentImg] = useState<string>(image)
  const [prevImg, setPrevImg] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<boolean>(false)

  useEffect(() => {
    if (image === currentImg) return
    setPrevImg(currentImg)
    setCurrentImg(image)
    setLoaded(false)
    const timer = window.setTimeout(() => setPrevImg(null), 850)
    return () => window.clearTimeout(timer)
  }, [image, currentImg])

  return (
    <div
      className="fixed inset-0 sm:absolute z-0 overflow-hidden select-none pointer-events-none"
      style={{ background: fallbackGrad }}
    >
      {/* Previous scene held briefly during smooth crossfade dissolve */}
      {prevImg && (
        <img
          src={prevImg}
          alt=""
          className="absolute inset-0 w-full h-full object-cover scale-105 opacity-100"
        />
      )}

      {/* Active high-art scene with gentle cinematic Ken Burns breath */}
      <img
        key={currentImg}
        src={currentImg}
        alt=""
        onLoad={() => setLoaded(true)}
        className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-700 ease-out anim-ken-burns ${
          loaded ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Real-time 60fps HTML5 Canvas weather / sakura / lanterns / rain / warp-stars */}
      <CanvasAtmosphere mode={atmosphere} intensity={rocketIntensity} />

      {/* Editorial scrims: open vivid art on Scenes 0–2; gentle translucent veil on Scenes 3–5 so city art softly shines through */}
      <div
        className={`absolute inset-0 z-20 transition-all duration-500 ${
          dimmed ? 'backdrop-blur-[4px]' : ''
        }`}
        style={{
          background: dimmed
            ? 'linear-gradient(180deg, rgba(8, 12, 21, 0.62) 0%, rgba(10, 16, 29, 0.54) 50%, rgba(7, 11, 20, 0.72) 100%)'
            : 'linear-gradient(180deg, rgba(0, 0, 0, 0.65) 0%, rgba(0, 0, 0, 0.14) 48%, rgba(0, 0, 0, 0.88) 100%)',
        }}
      />
    </div>
  )
}
