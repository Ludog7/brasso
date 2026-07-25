import {
  CLEARED_PIN_LOCK_STATE,
  isPinLocked,
  pinFormatRejection,
  pinLockJustExpired,
  pinLockRemainingMs,
  pinTrivialRejection,
  registerPinFailure,
  requiredPinLength,
} from "@brasso/core";

import type { AuditService } from "../audit/service.js";
import { equalizeTiming, hashSecret, verifySecret } from "./argon2.js";
import {
  InvalidPinError,
  PinAbsentError,
  PinFormatError,
  PinLockedError,
  PinRenewalNotRequiredError,
  PinRenewalRequiredError,
  PinRequiresPasswordSessionError,
  PinTrivialError,
  PinUserNotFoundError,
} from "./pin.errors.js";
import type { AuthMethod, AuthRepository, AuthUserRecord, PinSelectorUser } from "./repository.js";
import { type AuthService, InvalidCredentialsError, type LoginResult } from "./service.js";

/** Acteur d'une opération de PIN : session s'il y en a une, plus l'IP. */
export interface PinActor {
  userId: string | null;
  ip: string | null;
}

/** Identifiant présenté pour un renouvellement imposé (ADR-13 §5). */
export type RenewalCredential =
  | { kind: "PIN"; userId: string; pin: string }
  | { kind: "PASSWORD"; email: string; password: string };

/** Type de ressource d'audit — convention du journal (`member`, `settings`…). */
const AUDIT_RESOURCE = "user";

/**
 * Bascule d'utilisateur par PIN (M10-06, ADR-13).
 *
 * Le service **n'invente aucun nombre** : seuils, fenêtres, paliers et durées
 * viennent de `@brasso/core` (`auth/pin.ts`), qui les tient d'ADR-13. Il porte
 * ce que `core` ne peut pas porter : les hashes, la base, le journal d'audit.
 *
 * Trois invariants tenus ici et pas ailleurs :
 *
 * 1. **le PIN ne sort jamais** — aucune route ne le restitue, aucun message ne le
 *    cite, aucune entrée d'audit ne le contient (pas même un extrait) ;
 * 2. **un échec répond toujours la même chose** (spec E), et met le même temps :
 *    compte inconnu, compte sans PIN et mauvais PIN passent par
 *    `equalizeTiming` ;
 * 3. **pendant un verrou, on ne vérifie rien** — ni le PIN, ni le compteur. Le
 *    compter reviendrait à laisser un tiers maintenir un compte verrouillé sans
 *    fin, soit le déni de service qu'ADR-13 §3 écarte en choisissant la portée
 *    « par utilisateur ».
 */
export class PinService {
  constructor(
    private readonly repo: AuthRepository,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Comptes du sélecteur (ADR-13 §4) : actifs, porteurs d'un PIN, **nom
   * d'affichage seul**. L'énumération est assumée par l'ADR — dans un local
   * associatif sur appliance LAN-only, la liste des bénévoles n'est pas un
   * secret, et exiger un identifiant au clavier tactile rétablirait le frein que
   * la fonctionnalité supprime.
   */
  listSelectorUsers(): Promise<PinSelectorUser[]> {
    return this.repo.listPinSelectorUsers();
  }

  /**
   * Bascule : ré-authentification par PIN ouvrant une session de 12 h avec
   * verrouillage à 10 min d'inactivité (ADR-13 §4).
   */
  async switchByPin(userId: string, pin: string, actor: PinActor): Promise<LoginResult> {
    const now = new Date();
    const user = await this.repo.findUserById(userId);

    // Compte inconnu, inactif ou sans PIN : même réponse, même temps.
    if (!user || !user.isActive || user.pinHash === null) {
      await equalizeTiming(pin);
      await this.recordFailure(userId, actor);
      throw new InvalidPinError();
    }

    await this.verifyPinOrFail(user, pin, actor, now);

    /**
     * ADR-13 §5 — promotion au rôle `admin` d'un compte à PIN court. La longueur
     * n'est **pas** stockée (un hash Argon2id ne la révèle pas) : ce contrôle
     * n'est possible qu'ici, à l'instant où le PIN est saisi. Le PIN court est
     * accepté **une dernière fois**, on pose le marqueur, et la session attend le
     * nouveau PIN — invalider le PIN à la seconde de la promotion enfermerait
     * dehors un admin promu par quelqu'un d'autre, en son absence.
     *
     * Comparaison **stricte à la baisse** : un PIN plus court que ce que les
     * rôles exigent déclenche le renouvellement, un PIN plus long non. Un ancien
     * admin rétrogradé garde ses 6 chiffres — le raccourcir de force ajouterait
     * une friction sans rien gagner, et ADR-13 ne le demande pas.
     */
    if (pin.length < requiredPinLength(user.roles)) {
      await this.repo.setPinRenewalRequired(user.id, true);
      await this.audit.record({
        userId: user.id,
        action: "PIN_RENEWAL_REQUIRED",
        resourceType: AUDIT_RESOURCE,
        resourceId: user.id,
        ip: actor.ip,
        metadata: { mode: "ROLE_PROMOTION" },
      });
      throw new PinRenewalRequiredError();
    }

    if (user.pinRenewalRequired) {
      throw new PinRenewalRequiredError();
    }

    const session = await this.auth.issueSession(user, "PIN");
    await this.audit.record({
      userId: user.id,
      action: "PIN_SWITCH",
      resourceType: AUDIT_RESOURCE,
      resourceId: user.id,
      ip: actor.ip,
      metadata: { authMethod: "PIN" },
    });
    return session;
  }

  /**
   * Pose ou remplacement de son **propre** PIN, depuis une session ouverte par
   * mot de passe (ADR-13 §5) : on ne pose pas un PIN depuis une session ouverte
   * par PIN, sinon la preuve faible se régénère elle-même indéfiniment.
   */
  async setOwnPin(
    userId: string,
    pin: string,
    sessionMethod: AuthMethod,
    actor: PinActor,
  ): Promise<void> {
    if (sessionMethod !== "PASSWORD") {
      throw new PinRequiresPasswordSessionError();
    }

    const user = await this.repo.findUserById(userId);
    if (!user) {
      throw new PinUserNotFoundError();
    }

    const replaced = user.pinHash !== null;
    await this.validateNewPin(user, pin, actor);
    await this.repo.setPin(user.id, await hashSecret(pin), new Date());
    await this.audit.record({
      userId: user.id,
      action: replaced ? "PIN_RENEWED" : "PIN_SET",
      resourceType: AUDIT_RESOURCE,
      resourceId: user.id,
      ip: actor.ip,
    });
  }

  /**
   * Renouvellement **imposé** (ADR-13 §5) : la seule voie qui ouvre une session
   * pour un compte porteur du marqueur. L'identifiant présenté est ré-authentifié
   * ici même — c'est ce qui rend inutile tout jeton intermédiaire, et ce qui fait
   * qu'aucun chemin ne saute l'écran de renouvellement côté serveur.
   */
  async renew(
    credential: RenewalCredential,
    newPin: string,
    actor: PinActor,
  ): Promise<LoginResult> {
    const now = new Date();
    const user = await this.authenticateForRenewal(credential, actor, now);

    // Vérifié **après** l'authentification : autrement, la route dirait à un
    // inconnu quels comptes sont en attente de renouvellement.
    if (!user.pinRenewalRequired) {
      throw new PinRenewalNotRequiredError();
    }

    await this.validateNewPin(user, newPin, actor);
    await this.repo.setPin(user.id, await hashSecret(newPin), now);
    await this.audit.record({
      userId: user.id,
      action: "PIN_RENEWED",
      resourceType: AUDIT_RESOURCE,
      resourceId: user.id,
      ip: actor.ip,
      metadata: { mode: "FORCED" },
    });

    const session = await this.auth.issueSession(user, credential.kind);
    if (credential.kind === "PIN") {
      await this.audit.record({
        userId: user.id,
        action: "PIN_SWITCH",
        resourceType: AUDIT_RESOURCE,
        resourceId: user.id,
        ip: actor.ip,
        metadata: { authMethod: "PIN" },
      });
    }
    return session;
  }

  /** Efface le PIN d'un compte (admin) — sans jamais le lire (ADR-13 §5). */
  async adminClearPin(targetUserId: string, actor: PinActor): Promise<void> {
    await this.requireUser(targetUserId);
    await this.repo.clearPin(targetUserId);
    await this.audit.record({
      userId: actor.userId,
      action: "PIN_CLEARED",
      resourceType: AUDIT_RESOURCE,
      resourceId: targetUserId,
      ip: actor.ip,
    });
  }

  /** Force le renouvellement du PIN d'un compte (admin, ADR-13 §5). */
  async adminRequireRenewal(targetUserId: string, actor: PinActor): Promise<void> {
    const user = await this.requireUser(targetUserId);
    if (user.pinHash === null) {
      throw new PinAbsentError();
    }
    await this.repo.setPinRenewalRequired(targetUserId, true);
    await this.audit.record({
      userId: actor.userId,
      action: "PIN_RENEWAL_REQUIRED",
      resourceType: AUDIT_RESOURCE,
      resourceId: targetUserId,
      ip: actor.ip,
      metadata: { mode: "ADMIN" },
    });
  }

  /**
   * Lève un verrou immédiatement (admin, ADR-13 §3). Ce n'est **jamais** l'unique
   * issue — le verrou expire seul — mais un raccourci quand l'attente gêne.
   */
  async adminUnlock(targetUserId: string, actor: PinActor): Promise<void> {
    await this.requireUser(targetUserId);
    await this.repo.updatePinLockState(targetUserId, {
      pinFailedAttempts: CLEARED_PIN_LOCK_STATE.failedAttempts,
      pinFirstFailedAt: CLEARED_PIN_LOCK_STATE.firstFailedAt,
      pinLockedUntil: CLEARED_PIN_LOCK_STATE.lockedUntil,
    });
    await this.audit.record({
      userId: actor.userId,
      action: "PIN_UNLOCKED",
      resourceType: AUDIT_RESOURCE,
      resourceId: targetUserId,
      ip: actor.ip,
      metadata: { mode: "ADMIN", adminUserId: actor.userId },
    });
  }

  /** Charge un compte visé par une action d'administration, ou 404. */
  private async requireUser(userId: string): Promise<AuthUserRecord> {
    const user = await this.repo.findUserById(userId);
    if (!user) {
      throw new PinUserNotFoundError();
    }
    return user;
  }

  /**
   * Vérifie le PIN sous la politique de verrouillage d'ADR-13 §3, ou lève.
   * Rend la main silencieusement en cas de succès, l'état de verrouillage remis
   * à zéro (« une saisie réussie » remet le compteur à zéro).
   */
  private async verifyPinOrFail(
    user: AuthUserRecord,
    pin: string,
    actor: PinActor,
    now: Date,
  ): Promise<void> {
    const state = {
      failedAttempts: user.pinFailedAttempts,
      firstFailedAt: user.pinFirstFailedAt,
      lockedUntil: user.pinLockedUntil,
    };

    if (isPinLocked(state, now)) {
      throw new PinLockedError(pinLockRemainingMs(state, now));
    }

    // Levée automatique constatée à la première tentative qui suit l'échéance :
    // sans ordonnanceur, c'est le seul moment où l'événement peut être vu — et
    // ADR-13 §6 demande que la levée soit journalisée, automatique comprise.
    if (pinLockJustExpired(state, now)) {
      await this.audit.record({
        userId: null,
        action: "PIN_UNLOCKED",
        resourceType: AUDIT_RESOURCE,
        resourceId: user.id,
        ip: actor.ip,
        metadata: { mode: "AUTOMATIC" },
      });
    }

    if (await verifySecret(user.pinHash ?? "", pin)) {
      if (state.failedAttempts !== 0 || state.lockedUntil !== null) {
        await this.repo.updatePinLockState(user.id, {
          pinFailedAttempts: CLEARED_PIN_LOCK_STATE.failedAttempts,
          pinFirstFailedAt: CLEARED_PIN_LOCK_STATE.firstFailedAt,
          pinLockedUntil: CLEARED_PIN_LOCK_STATE.lockedUntil,
        });
      }
      return;
    }

    const outcome = registerPinFailure(state, now);
    await this.repo.updatePinLockState(user.id, {
      pinFailedAttempts: outcome.state.failedAttempts,
      pinFirstFailedAt: outcome.state.firstFailedAt,
      pinLockedUntil: outcome.state.lockedUntil,
    });
    await this.recordFailure(user.id, actor);

    if (outcome.locked) {
      await this.audit.record({
        userId: null,
        action: "PIN_LOCKED",
        resourceType: AUDIT_RESOURCE,
        resourceId: user.id,
        ip: actor.ip,
        // Échéance et rang de l'échec : de quoi reconstituer la temporisation
        // après coup. Jamais le PIN, jamais un extrait.
        metadata: {
          lockedUntil: outcome.state.lockedUntil?.toISOString() ?? null,
          failedAttempts: outcome.state.failedAttempts,
        },
      });
    }

    throw new InvalidPinError();
  }

  /**
   * Échec de saisie journalisé avec **`userId: null`** : la tentative n'a pas
   * prouvé qui la faisait. Attribuer l'échec au compte visé reviendrait à écrire
   * au journal qu'il a agi, alors que c'est précisément ce dont on doute. Le
   * compte visé est en `resourceId`, qui n'a pas de clé étrangère (M1-01) et
   * accepte donc un identifiant inconnu.
   */
  private async recordFailure(targetUserId: string, actor: PinActor): Promise<void> {
    await this.audit.record({
      userId: null,
      action: "PIN_SWITCH_FAILED",
      resourceType: AUDIT_RESOURCE,
      resourceId: targetUserId,
      ip: actor.ip,
    });
  }

  /** Ré-authentifie l'identifiant présenté pour un renouvellement imposé. */
  private async authenticateForRenewal(
    credential: RenewalCredential,
    actor: PinActor,
    now: Date,
  ): Promise<AuthUserRecord> {
    if (credential.kind === "PASSWORD") {
      const user = await this.repo.findUserByEmail(credential.email.trim().toLowerCase());
      if (!user || !user.isActive) {
        await equalizeTiming(credential.password);
        throw new InvalidCredentialsError();
      }
      if (!(await verifySecret(user.passwordHash, credential.password))) {
        throw new InvalidCredentialsError();
      }
      return user;
    }

    const user = await this.repo.findUserById(credential.userId);
    if (!user || !user.isActive || user.pinHash === null) {
      await equalizeTiming(credential.pin);
      await this.recordFailure(credential.userId, actor);
      throw new InvalidPinError();
    }

    // Le PIN **court** doit rester accepté ici : c'est la porte que l'admin promu
    // doit franchir pour poser son PIN long (ADR-13 §5). Seul `newPin` est
    // contrôlé en longueur.
    await this.verifyPinOrFail(user, credential.pin, actor, now);
    return user;
  }

  /**
   * Contrôle un PIN candidat : forme (longueur **exacte** selon les rôles,
   * chiffres seuls), trivialité (ADR-13 §2, règles 1-4) et identité au précédent
   * (règle 5, la seule qui exige le hash). Un refus est journalisé **sans la
   * valeur refusée** — seul le motif, qui porte sur un PIN jamais devenu secret.
   */
  private async validateNewPin(user: AuthUserRecord, pin: string, actor: PinActor): Promise<void> {
    const required = requiredPinLength(user.roles);

    const format = pinFormatRejection(pin, required);
    if (format !== null) {
      throw new PinFormatError(format, required);
    }

    const trivial = pinTrivialRejection(pin);
    if (trivial !== null) {
      await this.recordTrivialRejection(user.id, trivial, actor);
      throw new PinTrivialError(trivial);
    }

    if (user.pinHash !== null && (await verifySecret(user.pinHash, pin))) {
      await this.recordTrivialRejection(user.id, "UNCHANGED", actor);
      throw new PinTrivialError("UNCHANGED");
    }
  }

  private async recordTrivialRejection(
    userId: string,
    rejection: string,
    actor: PinActor,
  ): Promise<void> {
    await this.audit.record({
      userId,
      action: "PIN_REJECTED_TRIVIAL",
      resourceType: AUDIT_RESOURCE,
      resourceId: userId,
      ip: actor.ip,
      metadata: { rejection },
    });
  }
}
