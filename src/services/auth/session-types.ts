export type AuthenticatedUser = {
  id: string;
  displayName: string;
  email: string;
};

export type TokenPair = {
  accessToken: string;
  accessExpiresAt: Date;
  refreshToken: string;
  refreshExpiresAt: Date;
};

export type RefreshResult = {
  user: AuthenticatedUser;
  tokens: TokenPair;
} | null;
