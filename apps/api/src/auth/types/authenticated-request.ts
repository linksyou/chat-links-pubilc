export type AuthenticatedUser = {
  sub: string;
  email: string;
};

export type AuthenticatedRequest = {
  headers: {
    authorization?: string;
  };
  user: AuthenticatedUser;
};
