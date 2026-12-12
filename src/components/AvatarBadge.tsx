interface AvatarBadgeProps {
  name: string
  emoji: string
  color: string
  image?: string
  className?: string
  emojiClassName?: string
}

export function AvatarBadge({
  name,
  emoji,
  color,
  image,
  className = 'h-9 w-9 rounded-xl',
  emojiClassName = 'text-lg',
}: AvatarBadgeProps) {
  return (
    <div
      className={`flex shrink-0 items-center justify-center overflow-hidden ${className}`}
      style={{ backgroundColor: image ? '#161920' : `${color}28` }}
    >
      {image ? (
        <img src={image} alt={name} className="h-full w-full object-cover" />
      ) : (
        <span role="img" aria-label={name} className={emojiClassName}>
          {emoji}
        </span>
      )}
    </div>
  )
}
