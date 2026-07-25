import type { PrismaClient } from "@brasso/db";

/** Méthode d'ouverture d'une session (ADR-13 §6) — miroir de l'enum Prisma. */
export type AuthMethod = "PASSWORD" | "PIN";

/**
 * Utilisateur tel que lu pour l'authentification (inclut les hashes).
 *
 * Les champs `pin*` viennent de M10-04 (ADR-13). `pinHash === null` signifie
 * **pas de PIN**, et c'est un état normal : le compte n'apparaît pas au sélecteur
 * de bascule et se connecte par mot de passe.
 */
export interface AuthUserRecord {
  id: string;
  email: string;
  displayName: string;
  passwordHash: string;
  isActive: boolean;
  /** Clés des rôles RBAC affectés (via `UserRole` → `Role.key`). */
  roles: string[];
  /** Hash Argon2id du PIN de bascule, `null` si le compte n'en a pas. */
  pinHash: string | null;
  /** Renouvellement imposé avant toute ouverture de session (ADR-13 §5). */
  pinRenewalRequired: boolean;
  /** État de verrouillage (ADR-13 §3) — la politique vit dans `@brasso/core`. */
  pinFailedAttempts: number;
  pinFirstFailedAt: Date | null;
  pinLockedUntil: Date | null;
}

/** Session persistée : on ne stocke que le hash du token, jamais le token brut. */
export interface SessionRecord {
  tokenHash: string;
  userId: string;
  expiresAt: Date;
  /**
   * Méthode d'ouverture (ADR-13 §6). Portée par la session et non par
   * l'utilisateur : le même compte peut avoir une session mot de passe sur un
   * poste et une session PIN sur un autre.
   */
  authMethod: AuthMethod;
  /**
   * Horodatage de création — posé **explicitement** par le service et non laissé
   * au défaut de la base : c'est lui qui borne les 12 h absolues d'une session
   * PIN (ADR-13 §4), donc il doit être lisible et déterministe en test.
   */
  createdAt: Date;
}

/** Compte proposé par le sélecteur de bascule (ADR-13 §4). */
export interface PinSelectorUser {
  id: string;
  displayName: string;
}

/** Nouvel état de verrouillage à écrire (les trois colonnes de M10-04). */
export interface PinLockStateUpdate {
  pinFailedAttempts: number;
  pinFirstFailedAt: Date | null;
  pinLockedUntil: Date | null;
}

/**
 * Accès aux données d'auth. L'interface permet d'injecter une implémentation
 * en mémoire dans les tests (hermétiques, sans base) tout en gardant Prisma en
 * production.
 */
export interface AuthRepository {
  findUserByEmail(email: string): Promise<AuthUserRecord | null>;
  findUserById(id: string): Promise<AuthUserRecord | null>;
  createSession(session: SessionRecord): Promise<void>;
  findSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  deleteSession(tokenHash: string): Promise<void>;
  /**
   * Repousse l'échéance d'une session — verrouillage par inactivité des sessions
   * PIN (ADR-13 §4), qui glisse `expiresAt` au lieu d'ajouter une colonne.
   */
  touchSession(tokenHash: string, expiresAt: Date): Promise<void>;
  /**
   * Comptes proposés au sélecteur : **actifs et porteurs d'un PIN**, nom
   * d'affichage seul. ADR-13 §4 borne l'exposition à ce champ — ni rôle, ni
   * courriel, ni état de verrouillage.
   */
  listPinSelectorUsers(): Promise<PinSelectorUser[]>;
  /** Pose ou remplace le PIN, et solde un renouvellement dû (ADR-13 §5). */
  setPin(userId: string, pinHash: string, updatedAt: Date): Promise<void>;
  /** Efface le PIN et l'état de verrouillage (réinitialisation admin). */
  clearPin(userId: string): Promise<void>;
  /** Pose ou lève le marqueur de renouvellement (ADR-13 §5). */
  setPinRenewalRequired(userId: string, required: boolean): Promise<void>;
  /** Écrit l'état de verrouillage calculé par `@brasso/core`. */
  updatePinLockState(userId: string, state: PinLockStateUpdate): Promise<void>;
}

/** Colonnes lues pour l'auth + rôles (via jointure `UserRole`). */
const USER_SELECT = {
  id: true,
  email: true,
  displayName: true,
  passwordHash: true,
  isActive: true,
  roles: { select: { role: { select: { key: true } } } },
  pinHash: true,
  pinRenewalRequired: true,
  pinFailedAttempts: true,
  pinFirstFailedAt: true,
  pinLockedUntil: true,
} as const;

type UserRow = {
  id: string;
  email: string;
  displayName: string;
  passwordHash: string;
  isActive: boolean;
  roles: { role: { key: string } }[];
  pinHash: string | null;
  pinRenewalRequired: boolean;
  pinFailedAttempts: number;
  pinFirstFailedAt: Date | null;
  pinLockedUntil: Date | null;
};

/** Aplati la jointure `UserRole` en simple liste de clés de rôles. */
function toRecord(row: UserRow): AuthUserRecord {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    passwordHash: row.passwordHash,
    isActive: row.isActive,
    roles: row.roles.map((ur) => ur.role.key),
    pinHash: row.pinHash,
    pinRenewalRequired: row.pinRenewalRequired,
    pinFailedAttempts: row.pinFailedAttempts,
    pinFirstFailedAt: row.pinFirstFailedAt,
    pinLockedUntil: row.pinLockedUntil,
  };
}

export class PrismaAuthRepository implements AuthRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findUserByEmail(email: string): Promise<AuthUserRecord | null> {
    const row = await this.prisma.user.findUnique({ where: { email }, select: USER_SELECT });
    return row ? toRecord(row) : null;
  }

  async findUserById(id: string): Promise<AuthUserRecord | null> {
    const row = await this.prisma.user.findUnique({ where: { id }, select: USER_SELECT });
    return row ? toRecord(row) : null;
  }

  async createSession(session: SessionRecord): Promise<void> {
    await this.prisma.session.create({ data: session });
  }

  async findSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    return this.prisma.session.findUnique({
      where: { tokenHash },
      select: {
        tokenHash: true,
        userId: true,
        expiresAt: true,
        authMethod: true,
        createdAt: true,
      },
    });
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { tokenHash } });
  }

  async touchSession(tokenHash: string, expiresAt: Date): Promise<void> {
    await this.prisma.session.updateMany({ where: { tokenHash }, data: { expiresAt } });
  }

  /**
   * Projection **littérale** : deux colonnes nommées à la main. Un `select`
   * large filtré ensuite laisserait fuiter le prochain champ ajouté à `User` —
   * même discipline que la liste blanche publique de M10-05.
   */
  async listPinSelectorUsers(): Promise<PinSelectorUser[]> {
    return this.prisma.user.findMany({
      where: { isActive: true, pinHash: { not: null } },
      select: { id: true, displayName: true },
      orderBy: { displayName: "asc" },
    });
  }

  async setPin(userId: string, pinHash: string, updatedAt: Date): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        pinHash,
        pinUpdatedAt: updatedAt,
        // Poser un PIN de la bonne longueur solde le renouvellement dû, et
        // remet l'état de verrouillage à zéro : l'ancien secret n'existe plus,
        // les échecs qui le visaient n'ont plus d'objet.
        pinRenewalRequired: false,
        pinFailedAttempts: 0,
        pinFirstFailedAt: null,
        pinLockedUntil: null,
      },
    });
  }

  async clearPin(userId: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        pinHash: null,
        pinUpdatedAt: null,
        pinRenewalRequired: false,
        pinFailedAttempts: 0,
        pinFirstFailedAt: null,
        pinLockedUntil: null,
      },
    });
  }

  async setPinRenewalRequired(userId: string, required: boolean): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { pinRenewalRequired: required },
    });
  }

  async updatePinLockState(userId: string, state: PinLockStateUpdate): Promise<void> {
    await this.prisma.user.update({ where: { id: userId }, data: state });
  }
}
