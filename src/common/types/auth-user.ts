export interface AuthUser {
  id: string;
  type: 'STAFF' | 'CUSTOMER' | 'AFFILIATE' | 'INFLUENCER' | 'SERVICE' | 'PARTNER';
  sessionId: string;
  /** epoch seconds of last MFA verification on this session, if any */
  mfaAt: number | null;
}

export interface AccessTokenClaims {
  sub: string;
  typ: AuthUser['type'];
  sid: string;
  mfa: number | null;
  use: 'access';
}

export interface MfaTokenClaims {
  sub: string;
  use: 'mfa';
}
