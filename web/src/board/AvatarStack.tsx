/**
 * AvatarStack Component
 * Shows avatars of all users currently on the board
 * Displays initials with user color, tooltips with names
 */

import React from 'react';

interface AvatarStackProps {
  users: Array<{
    userId: string;
    name: string;
    color: string;
    lightColor: string;
  }>;
  maxVisible?: number;
  size?: number;
}

export const AvatarStack: React.FC<AvatarStackProps> = ({
  users,
  maxVisible = 5,
  size = 32,
}) => {
  if (users.length === 0) {
    return null;
  }

  const visibleUsers = users.slice(0, maxVisible);
  const remainingCount = users.length - maxVisible;

  const getInitials = (name: string): string => {
    return name
      .split(' ')
      .map(part => part[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);
  };

  return (
    <div
      className="avatar-stack"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: -size * 0.3,
        marginLeft: 'auto',
        paddingRight: '8px',
      }}
      role="group"
      aria-label={`${users.length} user${users.length !== 1 ? 's' : ''} online`}
    >
      {visibleUsers.map((user, index) => (
        <div
          key={user.userId}
          style={{
            width: size,
            height: size,
            borderRadius: '50%',
            backgroundColor: user.color,
            color: 'var(--accent-on-bg)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: size * 0.35,
            fontWeight: 600,
            fontFamily: 'system-ui, -apple-system, sans-serif',
            border: '2px solid var(--avatar-ring)',
            boxShadow: 'var(--shadow-cursor)',
            zIndex: visibleUsers.length - index,
            cursor: 'default',
            transition: 'transform 0.15s ease',
          }}
          onMouseEnter={e => {
            e.currentTarget.style.transform = 'scale(1.1)';
            e.currentTarget.style.zIndex = '9999';
          }}
          onMouseLeave={e => {
            e.currentTarget.style.transform = 'scale(1)';
            e.currentTarget.style.zIndex = String(visibleUsers.length - index);
          }}
          title={user.name}
          aria-label={`${user.name}`}
        >
          {getInitials(user.name)}
        </div>
      ))}

      {remainingCount > 0 && (
        <div
          style={{
            width: size,
            height: size,
            borderRadius: '50%',
            backgroundColor: 'var(--avatar-overflow-bg)',
            color: 'var(--accent-on-bg)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: size * 0.35,
            fontWeight: 600,
            fontFamily: 'system-ui, -apple-system, sans-serif',
            border: '2px solid var(--avatar-ring)',
            boxShadow: 'var(--shadow-cursor)',
            zIndex: 0,
          }}
          title={`${remainingCount} more user${remainingCount !== 1 ? 's' : ''}`}
          aria-label={`${remainingCount} more users`}
        >
          +{remainingCount}
        </div>
      )}
    </div>
  );
};