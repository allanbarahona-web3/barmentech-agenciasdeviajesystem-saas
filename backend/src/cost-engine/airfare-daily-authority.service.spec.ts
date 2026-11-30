import { BadRequestException, ConflictException, NotFoundException, ValidationPipe } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { Reflector } from "@nestjs/core";
import { UserRole } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { ROLES_KEY } from "../auth/roles.decorator";
import { RolesGuard } from "../auth/roles.guard";
import { AirfareDailyAuthorityController } from "./airfare-daily-authority.controller";
import { AirfareDailyAuthorityService } from "./airfare-daily-authority.service";
import { ListAirfareDailyTasksDto, ReadAirfareTravelFreshnessDto } from "./dto/airfare-daily-authority.dto";
import { TenantBusinessDateResolver } from "./tenant-business-date.resolver";

const agent = { userId: "agent-a", name: "Agent A" };
const admin = { userId: "admin-a", name: "Admin A" };
const observation = { observedAmount: "125.50", sourceReference: "Quote 123", sourceUrl: "https://supplier.example/quote", reason: "Daily quote" };

describe("AIRFARE daily authority writes", () => {
  it("creates the first AGENT authority, snapshot, revision, and both pointers atomically using tenant-local business date", async () => {
    const context = serviceContext({ timezone: "America/Los_Angeles", now: new Date("2026-01-02T02:00:00.000Z") });

    const result = await context.service.registerAgentInitial("tenant-a", "component-a", observation, agent);

    expect(result).toMatchObject({ authorityId: "authority-a", revisionId: "revision-a", snapshotId: "snapshot-a", businessDate: "2026-01-01" });
    expect(context.tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(context.tx.tenantBillingConfiguration.findUnique).toHaveBeenCalledWith({ where: { tenantId: "tenant-a" }, select: { fiscalTimezone: true } });
    expect(context.tx.airfareDailyAuthority.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ tenantId: "tenant-a", costComponentId: "component-a" }) }));
    expect(context.tx.costSnapshot.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ amount: "125.50", currency: "USD", sequence: 3 }) }));
    expect(context.tx.airfareDailyAuthorityRevision.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ kind: "AGENT_INITIAL", observedAmount: "125.50", appliedSnapshotId: "snapshot-a", revisionNumber: 1 }) }));
    expect(context.tx.airfareDailyAuthority.updateMany).toHaveBeenCalledWith({ where: { id: "authority-a", tenantId: "tenant-a" }, data: { currentRevisionId: "revision-a" } });
    expect(context.tx.costComponent.updateMany).toHaveBeenCalledWith({ where: { id: "component-a", tenantId: "tenant-a" }, data: { currentSnapshotId: "snapshot-a" } });
    expect(context.tx.costAuditEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: "AIRFARE_DAILY_AUTHORITY_REGISTERED", reason: "Daily quote" }) }));
    expect(context.currentCosts.read).toHaveBeenCalledWith(context.tx, "tenant-a", "project-a");
    expect(context.tx.airfarePricingRepriceRequest.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        tenantId: "tenant-a", costingProjectId: "project-a", costComponentId: "component-a",
        airfareDailyAuthorityId: "authority-a", airfareDailyAuthorityRevisionId: "revision-a", costSnapshotId: "snapshot-a",
        revisionKind: "AGENT_INITIAL", sourceActorUserId: agent.userId, sourceActorName: agent.name,
        authoritativeTotalAmount: "1363.71000", currency: "USD", status: "PENDING",
      }),
    }));
    expect(context.tx.costComponent.updateMany.mock.invocationCallOrder[0]).toBeLessThan(context.tx.airfarePricingRepriceRequest.create.mock.invocationCallOrder[0]);
  });

  it("uses the tenant fallback timezone rather than the UTC calendar date when configuration is absent", async () => {
    const context = serviceContext({ timezone: null, now: new Date("2026-01-02T03:00:00.000Z") });
    await context.service.registerAgentInitial("tenant-a", "component-a", observation, agent);
    expect(context.tx.airfareDailyAuthority.create.mock.calls[0][0].data.businessDate.toISOString().slice(0, 10)).toBe("2026-01-01");
  });

  it("accepts a travel when every required airfare has today's authority", async () => {
    const context = freshnessContext([
      { costComponentId: "fare-a", title: "SJO-MAD", authorityId: "authority-a" },
      { costComponentId: "fare-b", title: "MAD-SJO", authorityId: "authority-b" },
    ]);

    await expect(
      context.service.assertTravelFreshInTransaction(context.tx, {
        tenantId: "tenant-a",
        sourceTravelType: "TRAVEL_PACKAGE",
        sourceTravelId: "package-a",
        now: new Date("2026-01-02T02:00:00.000Z"),
      }),
    ).resolves.toEqual({ businessDate: "2026-01-01", requiredAirfareCount: 2 });

    expect(context.tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(sqlText(context.tx.$queryRaw.mock.calls[1][0])).toContain("FOR UPDATE OF component, project, link");
  });

  it("rejects a missing or yesterday-only authority with stable trip and pending-fare context", async () => {
    const context = freshnessContext([
      { costComponentId: "fare-current", title: "SJO-MAD", authorityId: "authority-current" },
      { costComponentId: "fare-yesterday", title: "MAD-SJO", authorityId: null },
    ]);

    await expect(
      context.service.assertTravelFreshInTransaction(context.tx, {
        tenantId: "tenant-a",
        sourceTravelType: "TRAVEL_PACKAGE",
        sourceTravelId: "package-a",
        now: new Date("2026-01-02T18:00:00.000Z"),
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: "CONTRACT_AIRFARE_DAILY_FRESHNESS_REQUIRED",
        sourceTravelType: "TRAVEL_PACKAGE",
        sourceTravelId: "package-a",
        businessDate: "2026-01-02",
        pendingAirfareCount: 1,
        pendingAirfares: [{ costComponentId: "fare-yesterday", title: "MAD-SJO" }],
      }),
    });
  });

  it("allows a travel with no required airfare and keeps tenant/source filtering for internal trips", async () => {
    const context = freshnessContext([]);

    await expect(
      context.service.assertTravelFreshInTransaction(context.tx, {
        tenantId: "tenant-a",
        sourceTravelType: "INTERNAL_TRIP",
        sourceTravelId: "internal-a",
        now: new Date("2026-01-02T18:00:00.000Z"),
      }),
    ).resolves.toEqual({ businessDate: "2026-01-02", requiredAirfareCount: 0 });

    const faresSql = sqlText(context.tx.$queryRaw.mock.calls[1][0]);
    expect(faresSql).toContain('"internal_trip_costing_project_links"');
  });

  it("reads package freshness with the same tenant-local predicate without acquiring archive locks", async () => {
    const context = freshnessContext([
      { costComponentId: "fare-a", title: "SJO-MAD", authorityId: "authority-a" },
    ]);

    jest.useFakeTimers().setSystemTime(new Date("2026-01-02T02:00:00.000Z"));
    try {
      await expect(context.service.getTravelFreshness("tenant-a", {
        sourceTravelType: "TRAVEL_PACKAGE",
        sourceTravelId: "package-a",
      })).resolves.toEqual({
        sourceTravelType: "TRAVEL_PACKAGE",
        sourceTravelId: "package-a",
        businessDate: "2026-01-01",
        requiredAirfareCount: 1,
        pendingAirfareCount: 0,
        isFresh: true,
      });
    } finally {
      jest.useRealTimers();
    }

    expect(sqlText(context.tx.$queryRaw.mock.calls[0][0])).not.toContain("FOR UPDATE");
    expect(sqlText(context.tx.$queryRaw.mock.calls[1][0])).not.toContain("FOR UPDATE");
  });

  it("reads partially updated internal-trip fares and lets a valid trip with no required airfare pass", async () => {
    const partial = freshnessContext([
      { costComponentId: "fare-current", title: "SJO-LIR", authorityId: "authority-a" },
      { costComponentId: "fare-pending", title: "LIR-SJO", authorityId: null },
    ]);

    await expect(partial.service.getTravelFreshness("tenant-a", {
      sourceTravelType: "INTERNAL_TRIP",
      sourceTravelId: "internal-a",
    })).resolves.toMatchObject({ requiredAirfareCount: 2, pendingAirfareCount: 1, isFresh: false });
    expect(sqlText(partial.tx.$queryRaw.mock.calls[1][0])).toContain('"internal_trip_costing_project_links"');

    const noRequired = freshnessContext([]);
    await expect(noRequired.service.getTravelFreshness("tenant-a", {
      sourceTravelType: "TRAVEL_PACKAGE",
      sourceTravelId: "package-without-airfare",
    })).resolves.toMatchObject({ requiredAirfareCount: 0, pendingAirfareCount: 0, isFresh: true });
  });

  it("does not treat a missing or other-tenant travel as fresh", async () => {
    const context = freshnessContext([]);
    context.tx.$queryRaw.mockReset().mockResolvedValueOnce([]);

    await expect(context.service.getTravelFreshness("tenant-a", {
      sourceTravelType: "TRAVEL_PACKAGE",
      sourceTravelId: "other-tenant-package",
    })).rejects.toThrow("AIRFARE_DAILY_FRESHNESS_TRAVEL_NOT_FOUND");
    expect(context.tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it("does not inspect another tenant's trip or airfare components", async () => {
    const context = freshnessContext([]);
    context.tx.$queryRaw.mockReset().mockResolvedValueOnce([]);

    await expect(
      context.service.assertTravelFreshInTransaction(context.tx, {
        tenantId: "tenant-a",
        sourceTravelType: "TRAVEL_PACKAGE",
        sourceTravelId: "other-tenant-package",
        now: new Date("2026-01-02T18:00:00.000Z"),
      }),
    ).rejects.toThrow("AIRFARE_DAILY_FRESHNESS_TRAVEL_NOT_FOUND");

    expect(context.tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it("preserves first-write-wins and does not create a duplicate repricing request", async () => {
    const context = serviceContext();
    context.tx.airfareDailyAuthority.create.mockRejectedValue({ code: "P2002", meta: { target: ["tenantId", "costComponentId", "businessDate"] } });

    await expect(context.service.registerAgentInitial("tenant-a", "component-a", observation, agent)).rejects.toThrow(new ConflictException("AIRFARE_DAILY_AUTHORITY_ALREADY_REGISTERED"));
    expect(context.tx.costSnapshot.create).not.toHaveBeenCalled();
    expect(context.tx.airfareDailyAuthorityRevision.create).not.toHaveBeenCalled();
    expect(context.tx.costAuditEvent.create).not.toHaveBeenCalled();
    expect(context.tx.airfarePricingRepriceRequest.create).not.toHaveBeenCalled();
  });

  it("creates only one repricing request when a repeated daily registration is rejected", async () => {
    const context = serviceContext();
    context.tx.airfareDailyAuthority.create
      .mockResolvedValueOnce({ id: "authority-a" })
      .mockRejectedValueOnce({ code: "P2002", meta: { target: ["tenantId", "costComponentId", "businessDate"] } });

    await context.service.registerAgentInitial("tenant-a", "component-a", observation, agent);
    await expect(context.service.registerAgentInitial("tenant-a", "component-a", observation, agent)).rejects.toThrow(new ConflictException("AIRFARE_DAILY_AUTHORITY_ALREADY_REGISTERED"));

    expect(context.tx.airfarePricingRepriceRequest.create).toHaveBeenCalledTimes(1);
  });

  it("does not swallow unrelated persistence errors", async () => {
    const context = serviceContext();
    context.tx.airfareDailyAuthority.create.mockRejectedValue(new Error("storage unavailable"));
    await expect(context.service.registerAgentInitial("tenant-a", "component-a", observation, agent)).rejects.toThrow("storage unavailable");
  });

  it("rejects cross-tenant, non-AIRFARE, archived, unlinked, and terminal components through the single eligible lock", async () => {
    const context = serviceContext({ eligible: null });
    await expect(context.service.registerAgentInitial("tenant-b", "component-a", observation, agent)).rejects.toBeInstanceOf(NotFoundException);
    expect(context.tx.airfareDailyAuthority.create).not.toHaveBeenCalled();
  });

  it("rolls back when a later atomic write fails", async () => {
    const context = serviceContext({ rollbackOnError: true });
    context.tx.costAuditEvent.create.mockRejectedValue(new Error("audit failure"));
    await expect(context.service.registerAgentInitial("tenant-a", "component-a", observation, agent)).rejects.toThrow("audit failure");
    expect(context.root.rollback).toHaveBeenCalledTimes(1);
  });

  it("rolls back the AIRFARE mutation when durable repricing-request persistence fails", async () => {
    const context = serviceContext({ rollbackOnError: true });
    context.tx.airfarePricingRepriceRequest.create.mockRejectedValue(new Error("reprice request unavailable"));

    await expect(context.service.registerAgentInitial("tenant-a", "component-a", observation, agent)).rejects.toThrow("reprice request unavailable");

    expect(context.currentCosts.read).toHaveBeenCalledWith(context.tx, "tenant-a", "project-a");
    expect(context.root.rollback).toHaveBeenCalledTimes(1);
  });

  it("requires a nonblank ADMIN override reason", async () => {
    const context = serviceContext();
    await expect(context.service.override("tenant-a", "authority-a", { ...observation, overrideReason: " " }, admin)).rejects.toBeInstanceOf(BadRequestException);
    expect(context.root.$transaction).not.toHaveBeenCalled();
  });

  it("appends an ADMIN override revision and advances the authority and component pointers without changing the initial revision", async () => {
    const context = serviceContext({ authority: true });
    const result = await context.service.override("tenant-a", "authority-a", { ...observation, observedAmount: "140.25", overrideReason: "Supplier correction" }, admin);

    expect(result).toEqual({ authorityId: "authority-a", revisionId: "revision-a", snapshotId: "snapshot-a", repriceRequestId: "reprice-a" });
    expect(context.tx.airfareDailyAuthorityRevision.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ kind: "ADMIN_OVERRIDE", revisionNumber: 2, observedAmount: "140.25", overrideReason: "Supplier correction", appliedSnapshotId: "snapshot-a" }) }));
    expect(context.tx.airfareDailyAuthorityRevision.updateMany).not.toHaveBeenCalled();
    expect(context.tx.costSnapshot.updateMany).not.toHaveBeenCalled();
    expect(context.tx.airfareDailyAuthority.updateMany).toHaveBeenCalledWith({ where: { id: "authority-a", tenantId: "tenant-a" }, data: { currentRevisionId: "revision-a" } });
    expect(context.tx.costComponent.updateMany).toHaveBeenCalledWith({ where: { id: "component-a", tenantId: "tenant-a" }, data: { currentSnapshotId: "snapshot-a" } });
    expect(context.tx.costAuditEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ action: "AIRFARE_DAILY_AUTHORITY_OVERRIDDEN", reason: "Supplier correction", metadata: expect.objectContaining({ previousRevisionId: "revision-initial" }) }) }));
    expect(context.currentCosts.read).toHaveBeenCalledWith(context.tx, "tenant-a", "project-a");
    expect(context.tx.airfarePricingRepriceRequest.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        tenantId: "tenant-a", costingProjectId: "project-a", costComponentId: "component-a",
        airfareDailyAuthorityId: "authority-a", airfareDailyAuthorityRevisionId: "revision-a", costSnapshotId: "snapshot-a",
        revisionKind: "ADMIN_OVERRIDE", sourceActorUserId: admin.userId, sourceActorName: admin.name,
        authoritativeTotalAmount: "1363.71000", currency: "USD", status: "PENDING",
      }),
    }));
  });

  it("exposes AGENT initial and ADMIN override on separate guarded routes", () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, AirfareDailyAuthorityController)).toBeDefined();
    expect(Reflect.getMetadata(ROLES_KEY, AirfareDailyAuthorityController.prototype.registerAgentInitial)).toEqual([UserRole.AGENT]);
    expect(Reflect.getMetadata(ROLES_KEY, AirfareDailyAuthorityController.prototype.override)).toEqual([UserRole.ADMIN]);
    expect(canActivate(UserRole.ADMIN, "registerAgentInitial")).toBe(false);
    expect(canActivate(UserRole.AGENT, "override")).toBe(false);
  });

  it("requires prepared evidence before registration and exposes only a strict retry state when attachment fails", async () => {
    const service = { registerAgentInitial: jest.fn().mockResolvedValue({ authorityId: "authority-a", revisionId: "revision-a", snapshotId: "snapshot-a", repriceRequestId: "request-a", businessDate: "2026-01-01" }) };
    const evidence = {
      prepare: jest.fn().mockResolvedValue({ bytes: Buffer.from("pdf"), mimeType: "application/pdf", fileName: "quote.pdf" }),
      uploadPreparedAgentInitial: jest.fn().mockRejectedValue(new Error("storage unavailable")),
    };
    const jobs = { dispatch: jest.fn().mockResolvedValue(undefined) };
    const controller = new AirfareDailyAuthorityController(service as any, evidence as any, jobs as any);

    await expect(controller.registerAgentInitial({ user: { id: "agent-a", fullName: "Agent A", tenantId: "tenant-a" } }, "component-a", observation, { buffer: Buffer.from("pdf"), mimetype: "application/pdf", originalname: "quote.pdf", size: 3 })).resolves.toMatchObject({ snapshotId: "snapshot-a", evidenceAttached: false });

    expect(evidence.prepare).toHaveBeenCalledTimes(1);
    expect(service.registerAgentInitial).toHaveBeenCalledWith("tenant-a", "component-a", observation, agent);
    expect(jobs.dispatch).toHaveBeenCalledWith(expect.objectContaining({
      payload: { tenantId: "tenant-a", requestId: "request-a", eventVersion: 1 },
    }));
    expect(evidence.uploadPreparedAgentInitial).toHaveBeenCalledWith("tenant-a", "snapshot-a", expect.any(Object), agent);
  });

  it("does not attach evidence if first-write-wins rejects the registration", async () => {
    const service = { registerAgentInitial: jest.fn().mockRejectedValue(new ConflictException("AIRFARE_DAILY_AUTHORITY_ALREADY_REGISTERED")) };
    const evidence = { prepare: jest.fn().mockResolvedValue({ bytes: Buffer.from("pdf"), mimeType: "application/pdf", fileName: "quote.pdf" }), uploadPreparedAgentInitial: jest.fn() };
    const jobs = { dispatch: jest.fn() };
    const controller = new AirfareDailyAuthorityController(service as any, evidence as any, jobs as any);

    await expect(controller.registerAgentInitial({ user: { id: "agent-a", fullName: "Agent A", tenantId: "tenant-a" } }, "component-a", observation, { buffer: Buffer.from("pdf"), mimetype: "application/pdf", originalname: "quote.pdf", size: 3 })).rejects.toBeInstanceOf(ConflictException);

    expect(evidence.uploadPreparedAgentInitial).not.toHaveBeenCalled();
    expect(jobs.dispatch).not.toHaveBeenCalled();
  });

  it("dispatches a committed ADMIN override request", async () => {
    const service = { override: jest.fn().mockResolvedValue({ authorityId: "authority-a", revisionId: "revision-a", snapshotId: "snapshot-a", repriceRequestId: "request-a" }) };
    const jobs = { dispatch: jest.fn().mockResolvedValue(undefined) };
    const controller = new AirfareDailyAuthorityController(service as any, {} as any, jobs as any);

    await expect(controller.override({ user: { id: "admin-a", fullName: "Admin A", tenantId: "tenant-a" } }, "authority-a", { ...observation, overrideReason: "Supplier correction" })).resolves.toMatchObject({ repriceRequestId: "request-a" });

    expect(jobs.dispatch).toHaveBeenCalledWith(expect.objectContaining({
      payload: { tenantId: "tenant-a", requestId: "request-a", eventVersion: 1 },
    }));
  });

  it("keeps the committed AIRFARE registration successful when queue dispatch fails", async () => {
    const service = { registerAgentInitial: jest.fn().mockResolvedValue({ authorityId: "authority-a", revisionId: "revision-a", snapshotId: "snapshot-a", repriceRequestId: "request-a", businessDate: "2026-01-01" }) };
    const evidence = { prepare: jest.fn().mockResolvedValue({ bytes: Buffer.from("pdf"), mimeType: "application/pdf", fileName: "quote.pdf" }), uploadPreparedAgentInitial: jest.fn().mockResolvedValue(undefined) };
    const jobs = { dispatch: jest.fn().mockRejectedValue(new Error("redis unavailable")) };
    const controller = new AirfareDailyAuthorityController(service as any, evidence as any, jobs as any);

    await expect(controller.registerAgentInitial({ user: { id: "agent-a", fullName: "Agent A", tenantId: "tenant-a" } }, "component-a", observation, { buffer: Buffer.from("pdf"), mimetype: "application/pdf", originalname: "quote.pdf", size: 3 })).resolves.toMatchObject({ snapshotId: "snapshot-a", evidenceAttached: true });

    expect(evidence.uploadPreparedAgentInitial).toHaveBeenCalled();
  });

  it("rejects a missing AGENT evidence file before the monetary authority write", async () => {
    const service = { registerAgentInitial: jest.fn() };
    const evidence = { prepare: jest.fn().mockRejectedValue(new BadRequestException("Invalid Cost Engine evidence file.")), uploadPreparedAgentInitial: jest.fn() };
    const controller = new AirfareDailyAuthorityController(service as any, evidence as any, { dispatch: jest.fn() } as any);

    await expect(controller.registerAgentInitial({ user: { id: "agent-a", fullName: "Agent A", tenantId: "tenant-a" } }, "component-a", observation, undefined)).rejects.toBeInstanceOf(BadRequestException);

    expect(service.registerAgentInitial).not.toHaveBeenCalled();
    expect(evidence.uploadPreparedAgentInitial).not.toHaveBeenCalled();
  });

  it("returns a single bounded AGENT task read model with AIRFARE route details and exact current cost", async () => {
    const context = serviceContext({ now: new Date("2026-01-02T03:00:00.000Z") });
    context.tx.$queryRaw.mockResolvedValueOnce([dailyTask({ total: 1 })]);

    const result = await context.service.listAgentDailyTasks("tenant-a", 1, 20);

    expect(result).toMatchObject({ total: 1, page: 1, pageSize: 20, tasks: [{
      costComponentId: "component-a", costingProjectId: "project-a", title: "SJO to MAD",
      sourceTravelType: "TRAVEL_PACKAGE", sourceTravelId: "package-a", travelName: "Spain",
      detailPayload: { flightType: "INTERNATIONAL", tripType: "ONE_WAY", origin: "SJO", destination: "MAD", departureDate: "2026-02-01", airline: "IB" },
      currentSnapshot: { amount: "125.50000", currency: "USD", actorName: "Admin A", capturedAt: new Date("2026-01-01T12:00:00.000Z"), sourceReference: "Quote 123", sourceUrl: "https://supplier.example/full-quote" }, baseCurrency: "USD", taskStatus: "PENDING",
    }] });
    expect(context.tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(context.tx.costComponent.findFirst).toBeUndefined();
    expect(context.tx.costSnapshot.findMany).toBeUndefined();
    const taskSql = context.tx.$queryRaw.mock.calls[0][0].join("");
    expect(taskSql).toContain('"TravelPackage"');
    expect(taskSql).toContain('"internal_trips"');
    expect(taskSql).toContain('authority."id" IS NULL');
    expect(taskSql).toContain("'CANCELLED', 'COMPLETED'");
    expect(taskSql).toContain('DISTINCT ON ("costComponentId")');
    expect(taskSql).toContain('snapshot."capturedByName" AS "currentActorName"');
    expect(taskSql).toContain('snapshot."sourceUrl" AS "currentSourceUrl"');
    expect(taskSql).not.toContain('"cost_evidence"');
  });

  it("keeps independent AIRFARE components from the same travel entity as separate daily tasks", async () => {
    const context = serviceContext();
    context.tx.$queryRaw.mockResolvedValueOnce([
      dailyTask({ costComponentId: "component-sjo-mad", title: "SJO → MAD", total: 2 }),
      dailyTask({ costComponentId: "component-mad-cai", title: "MAD → CAI", detailPayload: { flightType: "INTERNATIONAL", tripType: "ONE_WAY", origin: "MAD", destination: "CAI", departureDate: "2026-02-02" }, total: 2 }),
    ]);

    const result = await context.service.listAgentDailyTasks("tenant-a", 1, 20);
    const tasks = result.tasks as Array<{ costComponentId: string; sourceTravelId: string }>;

    expect(tasks.map((task) => task.costComponentId)).toEqual(["component-sjo-mad", "component-mad-cai"]);
    expect(tasks.map((task) => task.sourceTravelId)).toEqual(["package-a", "package-a"]);
    expect(context.tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it("returns a formerly beyond-first-twenty matching fare on filtered page one", async () => {
    const context = serviceContext();
    context.tx.$queryRaw.mockResolvedValueOnce([dailyTask({ costComponentId: "component-21", travelName: "Objetivo veintiuno", total: 1 })]);

    const result = await context.service.listAgentDailyTasks("tenant-a", 1, 20, "objetivo");

    expect(result).toMatchObject({ total: 1, page: 1, pageSize: 20, totalPages: 1 });
    expect((result.tasks as Array<{ costComponentId: string }>)[0].costComponentId).toBe("component-21");
  });

  it("filters both tenant-scoped travel sources by trimmed trip name before count and pagination", async () => {
    const context = serviceContext();
    context.tx.$queryRaw.mockResolvedValueOnce([
      dailyTask({ costComponentId: "component-21", travelName: "Viaje a Europa", total: 2 }),
      dailyTask({ costComponentId: "internal-component-1", sourceType: "INTERNAL_TRIP", sourceTravelId: "internal-trip-a", travelName: "VIAJE A EUROPA interno", total: 2 }),
    ]);

    const result = await context.service.listAgentDailyTasks("tenant-a", 1, 20, "  viaje a europa  ");

    expect(result).toMatchObject({ total: 2, page: 1, pageSize: 20, totalPages: 1 });
    expect((result.tasks as Array<{ costComponentId: string }>).map((task) => task.costComponentId)).toEqual(["component-21", "internal-component-1"]);
    const [sql, ...parameters] = context.tx.$queryRaw.mock.calls[0];
    const taskSql = sql.join("");
    expect(taskSql.match(/travel\."name" ILIKE/g)).toHaveLength(2);
    expect(parameters.filter((value: unknown) => value === "%viaje a europa%")).toHaveLength(4);
    expect(parameters.filter((value: unknown) => value === "tenant-a")).toHaveLength(2);
    expect(parameters).not.toContain("tenant-b");
  });

  it("applies an exact trip identity before pagination, even when same-name trips exist", async () => {
    const context = serviceContext();
    context.tx.$queryRaw.mockResolvedValueOnce([
      dailyTask({ costComponentId: "component-21", sourceTravelId: "package-b", travelName: "Viaje compartido", total: 21 }),
    ]);

    const result = await context.service.listAgentDailyTasks("tenant-a", 1, 20, "viaje compartido", {
      sourceTravelType: "TRAVEL_PACKAGE",
      sourceTravelId: "package-b",
    });

    expect(result).toMatchObject({ total: 21, page: 1, pageSize: 20, totalPages: 2 });
    expect((result.tasks as Array<{ sourceTravelId: string }>)[0].sourceTravelId).toBe("package-b");
    const taskSql = sqlText(context.tx.$queryRaw.mock.calls[0][0]);
    expect(taskSql).toContain('"sourceType" =');
    expect(taskSql).toContain('"sourceTravelId" =');
    expect(taskSql).toContain('SELECT *, COUNT(*) OVER() AS "total" FROM deduplicated');
  });

  it("keeps an omitted or blank trip name equivalent to the existing pending-fare query", async () => {
    const context = serviceContext();
    context.tx.$queryRaw.mockResolvedValueOnce([dailyTask({ total: 21 })]);

    const result = await context.service.listAgentDailyTasks("tenant-a", 1, 20, "   ");

    expect(result).toMatchObject({ total: 21, page: 1, pageSize: 20, totalPages: 2 });
    const [, ...parameters] = context.tx.$queryRaw.mock.calls[0];
    expect(parameters.filter((value: unknown) => value === null)).toHaveLength(7);
  });

  it("normalizes the optional daily-task trip name at the API boundary and passes it to the tenant-scoped read", async () => {
    const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
    await expect(pipe.transform({ page: "1", pageSize: "20", tripName: "  Europa  " }, { type: "query", metatype: ListAirfareDailyTasksDto })).resolves.toMatchObject({ page: 1, pageSize: 20, tripName: "Europa" });
    await expect(pipe.transform({ tripName: "   " }, { type: "query", metatype: ListAirfareDailyTasksDto })).resolves.toMatchObject({ tripName: undefined });

    const service = { listAgentDailyTasks: jest.fn() };
    const controller = new AirfareDailyAuthorityController(service as any, {} as any, {} as any);
    controller.listDailyTasks({ user: { id: "agent-a", fullName: "Agent A", tenantId: "tenant-a" } }, { page: 1, pageSize: 20, tripName: "Europa" });
    expect(service.listAgentDailyTasks).toHaveBeenCalledWith("tenant-a", 1, 20, "Europa");
  });

  it("requires both exact daily-task filter fields and validates freshness sources at the API boundary", async () => {
    const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
    await expect(pipe.transform({ sourceTravelType: "TRAVEL_PACKAGE" }, { type: "query", metatype: ListAirfareDailyTasksDto })).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ sourceTravelId: "package-a" }, { type: "query", metatype: ListAirfareDailyTasksDto })).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ sourceTravelType: "OTHER", sourceTravelId: "package-a" }, { type: "query", metatype: ListAirfareDailyTasksDto })).rejects.toBeInstanceOf(BadRequestException);
    await expect(pipe.transform({ sourceTravelType: "INTERNAL_TRIP", sourceTravelId: "  internal-a  " }, { type: "query", metatype: ReadAirfareTravelFreshnessDto })).resolves.toMatchObject({ sourceTravelType: "INTERNAL_TRIP", sourceTravelId: "internal-a" });

    const service = { listAgentDailyTasks: jest.fn(), getTravelFreshness: jest.fn() };
    const controller = new AirfareDailyAuthorityController(service as any, {} as any, {} as any);
    controller.listDailyTasks({ user: { id: "agent-a", fullName: "Agent A", tenantId: "tenant-a" } }, {
      page: 1, pageSize: 20, sourceTravelType: "TRAVEL_PACKAGE", sourceTravelId: "package-a",
    });
    controller.getTravelFreshness({ user: { id: "agent-a", fullName: "Agent A", tenantId: "tenant-a" } }, {
      sourceTravelType: "TRAVEL_PACKAGE", sourceTravelId: "package-a",
    });
    expect(service.listAgentDailyTasks).toHaveBeenCalledWith("tenant-a", 1, 20, undefined, { sourceTravelType: "TRAVEL_PACKAGE", sourceTravelId: "package-a" });
    expect(service.getTravelFreshness).toHaveBeenCalledWith("tenant-a", { sourceTravelType: "TRAVEL_PACKAGE", sourceTravelId: "package-a" });
  });

  it("uses tenant-local business date for task eligibility and reports pending versus registered counts without row queries", async () => {
    const context = serviceContext({ timezone: "America/Los_Angeles", now: new Date("2026-01-02T02:00:00.000Z") });
    context.tx.$queryRaw.mockResolvedValueOnce([{ pendingToday: 2, registeredToday: 3 }]);

    await expect(context.service.getAgentDailyStatus("tenant-a")).resolves.toEqual({ businessDate: "2026-01-01", pendingToday: 2, registeredToday: 3 });
    expect(context.tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it("returns ADMIN history in bounded deterministic order without eager evidence and preserves observed versus applied amounts", async () => {
    const context = serviceContext();
    context.tx.$queryRaw.mockResolvedValueOnce([{ id: "component-a" }]).mockResolvedValueOnce([
      history({ revisionId: "override-a", revisionNumber: 2, kind: "ADMIN_OVERRIDE", observedAmount: "90.00000", appliedAmount: "95.00000", overrideReason: "Correction", appliedSnapshotId: "snapshot-override-a", total: 2 }),
      history({ revisionId: "initial-a", revisionNumber: 1, kind: "AGENT_INITIAL", total: 2 }),
    ]);

    const result = await context.service.listComponentHistory("tenant-a", "component-a", 1, 20);
    const revisions = result.history as Array<Record<string, unknown>>;

    expect(revisions).toHaveLength(2);
    expect(revisions[0]).toMatchObject({ revisionNumber: 2, isOverride: true, observedAmount: "90.00000", appliedAmount: "95.00000", overrideReason: "Correction", airfareDailyAuthorityId: "authority-a", appliedSnapshotId: "snapshot-override-a" });
    expect(revisions[1]).toMatchObject({ revisionNumber: 1, isOverride: false, airfareDailyAuthorityId: "authority-a", appliedSnapshotId: "snapshot-initial-a" });
    expect(context.tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(context.tx.costEvidence).toBeUndefined();
  });

  it("tenant-scopes project history and rejects a missing cross-tenant project before reading revisions", async () => {
    const context = serviceContext();
    context.tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(context.service.listProjectHistory("tenant-a", "project-b", 1, 20)).rejects.toBeInstanceOf(NotFoundException);
    expect(context.tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it("returns project-wide history with one bounded revision query after the tenant-scoped project check", async () => {
    const context = serviceContext();
    context.tx.$queryRaw.mockResolvedValueOnce([{ id: "project-a" }]).mockResolvedValueOnce([history({ total: 1 })]);

    const result = await context.service.listProjectHistory("tenant-a", "project-a", 1, 20);
    const projectHistory = result.history as Array<Record<string, unknown>>;

    expect(result).toMatchObject({ total: 1, page: 1, pageSize: 20 });
    expect(projectHistory[0]).toMatchObject({ airfareDailyAuthorityId: "authority-a", appliedSnapshotId: "snapshot-initial-a" });
    expect(context.tx.$queryRaw).toHaveBeenCalledTimes(2);
    const historySql = context.tx.$queryRaw.mock.calls[1][0].join("");
    expect(historySql).toContain('authority."id" AS "airfareDailyAuthorityId"');
    expect(historySql).toContain('revision."appliedSnapshotId"');
    expect(historySql).toContain('"cost_snapshots"');
    expect(historySql).not.toContain('"cost_evidence"');
    expect(historySql).toContain('authority."businessDate" DESC, revision."revisionNumber" DESC, revision."id" DESC');
  });

  it("guards daily task and history routes by their respective AGENT and ADMIN roles", () => {
    expect(Reflect.getMetadata(ROLES_KEY, AirfareDailyAuthorityController.prototype.listDailyTasks)).toEqual([UserRole.AGENT]);
    expect(Reflect.getMetadata(ROLES_KEY, AirfareDailyAuthorityController.prototype.getTravelFreshness)).toEqual([UserRole.AGENT]);
    expect(Reflect.getMetadata(ROLES_KEY, AirfareDailyAuthorityController.prototype.getDailyStatus)).toEqual([UserRole.AGENT]);
    expect(Reflect.getMetadata(ROLES_KEY, AirfareDailyAuthorityController.prototype.uploadAgentInitialEvidence)).toEqual([UserRole.AGENT]);
    expect(Reflect.getMetadata(ROLES_KEY, AirfareDailyAuthorityController.prototype.listComponentHistory)).toEqual([UserRole.ADMIN]);
    expect(Reflect.getMetadata(ROLES_KEY, AirfareDailyAuthorityController.prototype.listProjectHistory)).toEqual([UserRole.ADMIN]);
    expect(canActivate(UserRole.ADMIN, "listDailyTasks")).toBe(false);
    expect(canActivate(UserRole.AGENT, "listComponentHistory")).toBe(false);
  });
});

function serviceContext(options: { timezone?: string | null; now?: Date; eligible?: null; authority?: boolean; rollbackOnError?: boolean } = {}) {
  const tx: any = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn().mockResolvedValue(options.authority ? [authority()] : options.eligible === null ? [] : [component()]),
    tenantBillingConfiguration: { findUnique: jest.fn().mockResolvedValue(options.timezone === null ? null : { fiscalTimezone: options.timezone ?? "America/Costa_Rica" }) },
    airfareDailyAuthority: { create: jest.fn().mockResolvedValue({ id: "authority-a" }), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    airfareDailyAuthorityRevision: { create: jest.fn().mockResolvedValue({ id: "revision-a" }), findFirst: jest.fn().mockResolvedValue(options.authority ? { revisionNumber: 1 } : null), updateMany: jest.fn() },
    costSnapshot: { findFirst: jest.fn().mockResolvedValue({ sequence: 2 }), create: jest.fn().mockResolvedValue({ id: "snapshot-a" }), updateMany: jest.fn() },
    costComponent: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    costAuditEvent: { create: jest.fn().mockResolvedValue({ id: "audit-a" }) },
    airfarePricingRepriceRequest: { create: jest.fn().mockResolvedValue({ id: "reprice-a" }) },
  };
  const root: any = { rollback: jest.fn(), $transaction: jest.fn(async (work: (value: typeof tx) => Promise<unknown>) => { try { return await work(tx); } catch (error) { if (options.rollbackOnError) root.rollback(); throw error; } }) };
  const resolver = new TenantBusinessDateResolver();
  const now = options.now ?? new Date("2026-01-02T18:00:00.000Z");
  const resolve = resolver.resolve.bind(resolver);
  jest.spyOn(resolver, "resolve").mockImplementation((transaction, tenantId) => resolve(transaction, tenantId, now));
  const currentCosts = { read: jest.fn().mockResolvedValue({ costingProjectId: "project-a", baseCurrency: "USD", authoritativeTotalCost: "1363.71000" }) };
  return { root, tx, currentCosts, service: new AirfareDailyAuthorityService(root as PrismaService, resolver, currentCosts as any) };
}

function freshnessContext(fares: Array<{ costComponentId: string; title: string; authorityId: string | null }>) {
  const tx: any = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest
      .fn()
      .mockResolvedValueOnce([{ id: "source-a" }])
      .mockResolvedValueOnce(fares),
    tenantBillingConfiguration: {
      findUnique: jest.fn().mockResolvedValue({ fiscalTimezone: "America/Los_Angeles" }),
    },
  };
  const resolver = new TenantBusinessDateResolver();
  const root = {
    $transaction: jest.fn(async (work: (transaction: typeof tx) => Promise<unknown>) => work(tx)),
  };
  return {
    root,
    tx,
    service: new AirfareDailyAuthorityService(
      root as unknown as PrismaService,
      resolver,
      {} as any,
    ),
  };
}

function component() { return { id: "component-a", costingProjectId: "project-a", baseCurrency: "USD" }; }
function authority() { return { ...component(), authorityId: "authority-a", currentRevisionId: "revision-initial" }; }

function dailyTask(overrides: Record<string, unknown> = {}) {
  return {
    costComponentId: "component-a", costingProjectId: "project-a", sourceType: "TRAVEL_PACKAGE", sourceTravelId: "package-a",
    travelName: "Spain", startDate: new Date("2026-02-01T00:00:00.000Z"), endDate: new Date("2026-02-10T00:00:00.000Z"),
    title: "SJO to MAD", detailPayload: { flightType: "INTERNATIONAL", tripType: "ONE_WAY", origin: "SJO", destination: "MAD", departureDate: "2026-02-01", airline: "IB", hidden: "not-returned" },
    currentAmount: "125.50000", currentCurrency: "USD", currentActorName: "Admin A", currentCapturedAt: new Date("2026-01-01T12:00:00.000Z"), currentSourceReference: "Quote 123", currentSourceUrl: "https://supplier.example/full-quote", baseCurrency: "USD", total: 1, ...overrides,
  };
}

function history(overrides: Record<string, unknown> = {}) {
  return {
    businessDate: new Date("2026-01-01T00:00:00.000Z"), observedAmount: "100.00000", appliedAmount: "100.00000", kind: "AGENT_INITIAL",
    actorUserId: "agent-a", actorName: "Agent A", observedAt: new Date("2026-01-01T12:00:00.000Z"), createdAt: new Date("2026-01-01T12:00:00.000Z"),
    sourceReference: "Quote", sourceUrl: "https://supplier.example/quote", overrideReason: null, costComponentId: "component-a", costingProjectId: "project-a",
    airfareDailyAuthorityId: "authority-a", appliedSnapshotId: "snapshot-initial-a",
    title: "SJO to MAD", detailPayload: { origin: "SJO", destination: "MAD", departureDate: "2026-02-01" }, revisionNumber: 1, revisionId: "initial-a", total: 1, ...overrides,
  };
}

function sqlText(query: unknown) {
  if (Array.isArray(query)) return query.join("");
  if (query && typeof query === "object" && "strings" in query && Array.isArray((query as { strings: unknown }).strings)) {
    return ((query as { strings: string[] }).strings).join("");
  }
  return String(query);
}

function canActivate(role: UserRole, method: "registerAgentInitial" | "override" | "listDailyTasks" | "listComponentHistory") {
  try {
    return new RolesGuard(new Reflector()).canActivate({
      switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
      getHandler: () => AirfareDailyAuthorityController.prototype[method],
      getClass: () => AirfareDailyAuthorityController,
    } as never);
  } catch {
    return false;
  }
}
