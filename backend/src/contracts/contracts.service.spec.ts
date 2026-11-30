import { Prisma } from "@prisma/client";
import { ConflictException } from "@nestjs/common";
import { ContractsService } from "./contracts.service";
import type { TravelPackageCommercialPrice } from "../travel-pricing/travel-package-published-pricing.reader";

type CustomerRecord = {
  id: string;
  tenantId: string;
  fullName: string;
  idNumber: string;
  idType: string;
};

const holder: CustomerRecord = {
  id: "holder-1",
  tenantId: "tenant-1",
  fullName: "Holder Example",
  idNumber: "0102345678",
  idType: "Cedula",
};

const companionOne: CustomerRecord = {
  id: "companion-1",
  tenantId: "tenant-1",
  fullName: "Companion One",
  idNumber: "P100",
  idType: "Pasaporte",
};

const companionTwo: CustomerRecord = {
  id: "companion-2",
  tenantId: "tenant-1",
  fullName: "Companion Two",
  idNumber: "P200",
  idType: "Pasaporte",
};

const minor: CustomerRecord = {
  id: "minor-1",
  tenantId: "tenant-1",
  fullName: "Minor Example",
  idNumber: "P300",
  idType: "Pasaporte",
};

const minorTwo: CustomerRecord = {
  id: "minor-2",
  tenantId: "tenant-1",
  fullName: "Minor Two",
  idNumber: "P400",
  idType: "Pasaporte",
};

function createService(records: CustomerRecord[]) {
  const create = jest.fn();
  const update = jest.fn();
  const findFirst = jest.fn(({ where }: any) => {
    return Promise.resolve(
      records.find(
        (record) =>
          record.tenantId === where.tenantId &&
          (where.id
            ? record.id === where.id
            : record.idType === where.idType &&
              record.idNumber === where.idNumber),
      ) || null,
    )
  });
  const prisma = {
    client: {
      findFirst,
      findMany: jest.fn(({ where }: any) =>
        Promise.resolve(
          records
            .filter(
              (record) =>
                record.tenantId === where.tenantId &&
                where.OR.some(
                  (identity: any) =>
                    identity.idType === record.idType &&
                    identity.idNumber === record.idNumber,
                ),
            )
            .slice(0, 2),
        ),
      ),
      create,
      update,
    },
  };
  const dependencies = [prisma, ...Array(17).fill({})];
  const service = Reflect.construct(ContractsService, dependencies) as any;

  return {
    service,
    client: { findFirst, create, update },
  };
}

function createArchiveService(records: CustomerRecord[]) {
  const customerCreate = jest.fn();
  const customerUpdate = jest.fn();
  const commercialObligationCreateMany = jest.fn();
  const contractNoteCreateMany = jest.fn().mockResolvedValue({ count: 0 });
  const rollbackContractDelete = jest.fn().mockResolvedValue({ id: "contract-1" });
  const noteTransaction = {
    $executeRaw: jest.fn().mockResolvedValue(undefined),
    contractNote: { createMany: contractNoteCreateMany },
    contract: { delete: rollbackContractDelete },
  };
  const contractCreate = jest.fn(({ data }: any) =>
    Promise.resolve({
      id: "contract-1",
      contractNumber: data.contractNumber,
      clientId: data.clientId,
      paymentReference: data.paymentReference,
      status: data.status,
      createdAt: new Date("2026-07-26T12:00:00.000Z"),
      documents: [],
    }),
  );
  const prisma = {
    client: {
      findFirst: jest.fn(({ where }: any) => {
        return Promise.resolve(
          records.find(
            (record) =>
              record.tenantId === where.tenantId &&
              (where.id
                ? record.id === where.id
                : record.idType === where.idType &&
                  record.idNumber === where.idNumber),
          ) || null,
        )
      }),
      findMany: jest.fn(({ where }: any) =>
        Promise.resolve(
          records
            .filter(
              (record) =>
                record.tenantId === where.tenantId &&
                where.OR.some(
                  (identity: any) =>
                    identity.idType === record.idType &&
                    identity.idNumber === record.idNumber,
                ),
            )
            .slice(0, 2),
        ),
      ),
      create: customerCreate,
      update: customerUpdate,
    },
    tenant: {
      findUnique: jest.fn().mockResolvedValue({ subdomain: "tenant-one" }),
    },
    internalTrip: {
      findFirst: jest.fn(({ where }: any) =>
        Promise.resolve(
          where.id === "internal-trip-1" && where.tenantId === "tenant-1"
            ? { id: "internal-trip-1", currency: "CRC", price: 100, capacity: 10, occupiedSlots: 0, name: "Internal trip" }
            : null,
        ),
      ),
    },
    travelPackage: {
      findFirst: jest.fn(({ where }: any) =>
        Promise.resolve(
          where.id === "package-1" && where.tenantId === "tenant-1"
            ? { id: "package-1", priceCurrency: "USD", packagePrice: 100, capacity: 10, occupiedSlots: 0, name: "Travel package" }
            : null,
        ),
      ),
    },
    contract: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: contractCreate,
    },
    commercialObligation: {
      createMany: commercialObligationCreateMany,
    },
    $transaction: jest.fn(async (work: (tx: typeof noteTransaction) => unknown) => work(noteTransaction)),
  };
  const travelCapacityValidation = {
    validateTripCapacity: jest.fn().mockResolvedValue(undefined),
  };
  const jobDispatcher = {
    dispatch: jest.fn().mockResolvedValue(undefined),
  };
  const publishedTravelPackagePricing = {
    read: jest.fn<Promise<TravelPackageCommercialPrice>, [string, string]>((tenantId: string, travelPackageId: string) => {
      if (tenantId === "tenant-1" && travelPackageId === "package-1") {
        return Promise.resolve({
          kind: "LEGACY",
          travelPackageId: "package-1",
          packagePrice: "100",
          currency: "USD",
        });
      }
      return Promise.reject(new Error("El paquete de viaje no existe o no pertenece al tenant del contrato."));
    }),
    readInTransaction: jest.fn<
      Promise<TravelPackageCommercialPrice>,
      [unknown, string, string]
    >((_tx: unknown, tenantId: string, travelPackageId: string) => {
      if (tenantId === "tenant-1" && travelPackageId === "package-1") {
        return Promise.resolve({
          kind: "LEGACY",
          travelPackageId: "package-1",
          packagePrice: "100",
          currency: "USD",
        });
      }
      return Promise.reject(
        new Error("El paquete de viaje no existe o no pertenece al tenant del contrato."),
      );
    }),
  };
  const airfareDailyAuthorities = {
    assertTravelFreshInTransaction: jest.fn().mockResolvedValue({
      businessDate: "2026-11-07",
      requiredAirfareCount: 0,
    }),
  };
  (noteTransaction as any).internalTrip = prisma.internalTrip;
  (noteTransaction as any).travelPackage = prisma.travelPackage;
  (noteTransaction as any).contract = {
    ...noteTransaction.contract,
    create: contractCreate,
  };
  const dependencies = [
    prisma,
    { get: jest.fn((_key: string, fallback: unknown) => fallback) },
    {},
    travelCapacityValidation,
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    { uploadObject: jest.fn().mockResolvedValue(undefined) },
    jobDispatcher,
    {},
    publishedTravelPackagePricing,
    airfareDailyAuthorities,
  ];
  const service = Reflect.construct(ContractsService, dependencies) as any;

  return {
    service,
    contractCreate,
    customerCreate,
    customerUpdate,
    internalTripFindFirst: prisma.internalTrip.findFirst,
    travelPackageFindFirst: prisma.travelPackage.findFirst,
    travelCapacityValidation,
    publishedTravelPackagePricing,
    airfareDailyAuthorities,
    commercialObligationCreateMany,
    contractNoteCreateMany,
    rollbackContractDelete,
    noteTransaction,
    jobDispatcher,
  };
}

function holderPayload(overrides: Record<string, unknown> = {}) {
  return {
    selectedCustomerId: holder.id,
    fullName: holder.fullName,
    idNumber: holder.idNumber,
    idType: holder.idType,
    ...overrides,
  };
}

function companionPayload(
  customer: CustomerRecord,
  overrides: Record<string, unknown> = {},
) {
  return {
    selectedCustomerId: customer.id,
    fullName: customer.fullName,
    idNumber: customer.idNumber,
    idType: customer.idType,
    ...overrides,
  };
}

function minorPayload(
  customer: CustomerRecord,
  overrides: Record<string, unknown> = {},
) {
  return {
    selectedCustomerId: customer.id,
    minorName: customer.fullName,
    minorId: customer.idNumber,
    minorIdType: customer.idType,
    ...overrides,
  };
}

function publishedPrice(perPersonSellingPrice: string) {
  return {
    kind: "PRICING_PUBLISHED" as const,
    travelPackageId: "package-1",
    publicationId: "publication-1",
    costingProjectId: "project-1",
    pricingCalculationVersionId: "version-1",
    perPersonSellingPrice,
    currency: "USD",
    unitScope: "PER_PERSON" as const,
    commercialFloorPrice: "400.00000",
  };
}

function packageArchiveDto(payload: Record<string, unknown>) {
  return {
    contractNumber: "CT-PACKAGE",
    clientFullName: holder.fullName,
    clientIdNumber: holder.idNumber,
    clientEmail: "holder@example.com",
    destination: "Destination",
    contractHtml: "<html></html>",
    paymentConditionType: "CASH",
    paymentMethod: "BANK_TRANSFER",
    payloadJson: JSON.stringify({
      selectedCustomerId: holder.id,
      clientIdType: holder.idType,
      travelPackageId: "package-1",
      reservationAmount: "0",
      ...payload,
    }),
  };
}

describe("ContractsService archive customer identity resolution", () => {
  it("uses the holder ID selected in Customer Lookup without mutating Customers", async () => {
    const { service, client } = createService([holder]);

    const result = await service.resolveArchiveParticipants(
      holder.tenantId,
      holderPayload(),
      [],
      [],
    );

    expect(result.client.id).toBe(holder.id);
    expect(client.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: holder.id, tenantId: holder.tenantId },
      }),
    );
    expect(client.create).not.toHaveBeenCalled();
    expect(client.update).not.toHaveBeenCalled();
  });

  it("rejects an invalid holder ID", async () => {
    const { service } = createService([holder]);

    await expect(
      service.resolveArchiveParticipants(
        holder.tenantId,
        holderPayload({ selectedCustomerId: "missing" }),
        [],
        [],
      ),
    ).rejects.toThrow(/cliente inválido/);
  });

  it("rejects a cross-tenant holder ID", async () => {
    const foreignHolder = { ...holder, tenantId: "tenant-2" };
    const { service } = createService([foreignHolder]);

    await expect(
      service.resolveArchiveParticipants(
        "tenant-1",
        holderPayload(),
        [],
        [],
      ),
    ).rejects.toThrow(/otro tenant/);
  });

  it("rejects a holder identity mismatch", async () => {
    const { service } = createService([holder]);

    await expect(
      service.resolveArchiveParticipants(
        holder.tenantId,
        holderPayload({ fullName: "Different Person" }),
        [],
        [],
      ),
    ).rejects.toThrow(/no coincide/);
  });

  it("preserves IDs for multiple companions selected through Companion Lookup", async () => {
    const { service } = createService([
      holder,
      companionOne,
      companionTwo,
    ]);

    const result = await service.resolveArchiveParticipants(
      holder.tenantId,
      holderPayload(),
      [
        companionPayload(companionOne),
        companionPayload(companionTwo),
      ],
      [],
    );

    expect(result.enrichedCompanions).toEqual([
      expect.objectContaining({ selectedCustomerId: companionOne.id }),
      expect.objectContaining({ selectedCustomerId: companionTwo.id }),
    ]);
  });

  it("rejects duplicate companion IDs, including reuse of the holder ID", async () => {
    const { service } = createService([holder, companionOne]);

    await expect(
      service.resolveArchiveParticipants(
        holder.tenantId,
        holderPayload(),
        [
          companionPayload(companionOne),
          companionPayload(companionOne),
        ],
        [],
      ),
    ).rejects.toThrow(/duplicado/);

    await expect(
      service.resolveArchiveParticipants(
        holder.tenantId,
        holderPayload(),
        [companionPayload(holder)],
        [],
      ),
    ).rejects.toThrow(/duplicado/);
  });

  it("rejects invalid and cross-tenant companion IDs", async () => {
    const foreignCompanion = {
      ...companionOne,
      tenantId: "tenant-2",
    };
    const { service } = createService([holder, foreignCompanion]);

    await expect(
      service.resolveArchiveParticipants(
        holder.tenantId,
        holderPayload(),
        [companionPayload(companionOne)],
        [],
      ),
    ).rejects.toThrow(/otro tenant/);

    await expect(
      service.resolveArchiveParticipants(
        holder.tenantId,
        holderPayload(),
        [
          companionPayload(companionOne, {
            selectedCustomerId: "missing",
          }),
        ],
        [],
      ),
    ).rejects.toThrow(/cliente inválido/);
  });

  it("rejects a companion identity mismatch", async () => {
    const { service } = createService([holder, companionOne]);

    await expect(
      service.resolveArchiveParticipants(
        holder.tenantId,
        holderPayload(),
        [companionPayload(companionOne, { idNumber: "DIFFERENT" })],
        [],
      ),
    ).rejects.toThrow(/no coincide/);
  });

  it("resolves a legacy draft without selectedCustomerId through existing Customers", async () => {
    const { service, client } = createService([holder, companionOne]);

    const result = await service.resolveArchiveParticipants(
      holder.tenantId,
      holderPayload({ selectedCustomerId: undefined }),
      [
        companionPayload(companionOne, {
          selectedCustomerId: undefined,
        }),
      ],
      [],
    );

    expect(result.client.id).toBe(holder.id);
    expect(result.enrichedCompanions[0].selectedCustomerId).toBe(
      companionOne.id,
    );
    expect(client.findFirst).toHaveBeenCalledTimes(2);
  });

  it("resolves a formatted canonical physical identity without creating a Customer", async () => {
    const canonicalHolder: CustomerRecord = {
      id: "canonical-holder",
      tenantId: "tenant-1",
      fullName: "Canonical Holder",
      idType: "CEDULA_FISICA",
      idNumber: "303570962",
    };
    const { service, client } = createService([canonicalHolder]);

    const result = await service.resolveArchiveParticipants(
      canonicalHolder.tenantId,
      {
        selectedCustomerId: undefined,
        fullName: canonicalHolder.fullName,
        idType: canonicalHolder.idType,
        idNumber: "3-357-962",
      },
      [],
      [],
    );

    expect(result.client.id).toBe(canonicalHolder.id);
    expect(client.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: canonicalHolder.tenantId,
          idType: "CEDULA_FISICA",
          idNumber: "303570962",
        },
      }),
    );
    expect(client.create).not.toHaveBeenCalled();
    expect(client.update).not.toHaveBeenCalled();
  });

  it("rejects a legacy draft when its Customer no longer exists", async () => {
    const { service } = createService([]);

    await expect(
      service.resolveArchiveParticipants(
        holder.tenantId,
        holderPayload({ selectedCustomerId: undefined }),
        [],
        [],
      ),
    ).rejects.toThrow(/no existe como cliente/);
  });

  it("archives authoritative holder and companion IDs for dashboard, billing, notes, documents, and travel consumers", async () => {
    const {
      service,
      contractCreate,
      customerCreate,
      customerUpdate,
      internalTripFindFirst,
      travelCapacityValidation,
      commercialObligationCreateMany,
    } = createArchiveService([holder, companionOne, minor]);
    const companion = companionPayload(companionOne);

    await service.archiveContract(
      {
        id: "agent-1",
        email: "agent@example.com",
        fullName: "Agent Example",
        tenantId: holder.tenantId,
      },
      {
        contractNumber: "CT-1",
        clientFullName: holder.fullName,
        clientIdNumber: holder.idNumber,
        clientEmail: "holder@example.com",
        destination: "Destination",
        paymentConditionType: "CASH",
        paymentMethod: "CARD",
        payloadJson: JSON.stringify({
          selectedCustomerId: holder.id,
          clientIdType: holder.idType,
          totalAmount: "1000.12345",
          reservationAmount: "0",
          reservationCurrencyCode: "USD",
          commercialTaxTreatment: "TAX_EXCLUDED",
          companions: [companion],
          minors: [
            {
              selectedCustomerId: minor.id,
              minorName: minor.fullName,
              minorIdType: minor.idType,
              minorId: minor.idNumber,
            },
          ],
        }),
        internalTripId: "internal-trip-1",
      },
      [],
    );

    expect(contractCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          clientId: holder.id,
          commercialTotal: new Prisma.Decimal("1000.12345"),
          commercialCurrency: "CRC",
          paymentConditionType: "CASH",
          paymentDueDate: null,
          commercialTaxTreatment: "TAX_INCLUDED",
          payload: expect.objectContaining({
            selectedCustomerId: holder.id,
            reservationAmount: "0",
            reservationCurrencyCode: "CRC",
            paymentMethod: "CARD",
            paymentConditionType: "CASH",
            paymentDueDate: null,
            commercialTaxTreatment: "TAX_INCLUDED",
            companions: [
              expect.objectContaining({
                selectedCustomerId: companionOne.id,
              }),
            ],
            minors: [
              expect.objectContaining({
                selectedCustomerId: minor.id,
              }),
            ],
          }),
        }),
      }),
    );
    expect(internalTripFindFirst).toHaveBeenCalledWith({
      where: { id: "internal-trip-1", tenantId: "tenant-1" },
      select: { id: true, currency: true, price: true },
    });
    expect(travelCapacityValidation.validateTripCapacity).toHaveBeenCalledWith(
      "tenant-1",
      null,
      "internal-trip-1",
      3,
      "archiveContract",
    );
    expect(customerCreate).not.toHaveBeenCalled();
    expect(customerUpdate).not.toHaveBeenCalled();
    expect(commercialObligationCreateMany).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", undefined],
    ["unsupported", "CRYPTO"],
  ])("rejects a %s reservation payment method before creating the Contract", async (_label, paymentMethod) => {
    const { service, contractCreate } = createArchiveService([holder]);

    await expect(service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      {
        contractNumber: "CT-METHOD",
        clientFullName: holder.fullName,
        clientIdNumber: holder.idNumber,
        clientEmail: "holder@example.com",
        destination: "Destination",
        internalTripId: "internal-trip-1",
        paymentConditionType: "CASH",
        paymentMethod,
        payloadJson: JSON.stringify({ totalAmount: "100.00" }),
      },
      [],
    )).rejects.toThrow("CONTRACT_RESERVATION_PAYMENT_METHOD_INVALID");

    expect(contractCreate).not.toHaveBeenCalled();
  });

  it("archives a server-owned TravelPackage currency snapshot using a tenant-scoped source", async () => {
    const { service, contractCreate, publishedTravelPackagePricing } =
      createArchiveService([holder]);

    await service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      {
        contractNumber: "CT-PACKAGE",
        clientFullName: holder.fullName,
        clientIdNumber: holder.idNumber,
        clientEmail: "holder@example.com",
        destination: "Destination",
        contractHtml: "<html></html>",
        paymentConditionType: "CASH",
        paymentMethod: "BANK_TRANSFER",
        payloadJson: JSON.stringify({
          selectedCustomerId: holder.id,
          clientIdType: holder.idType,
          travelPackageId: "package-1",
          totalAmount: "750.00",
          reservationAmount: "0",
          reservationCurrencyCode: "CRC",
        }),
      },
      [],
    );

    expect(publishedTravelPackagePricing.readInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      "tenant-1",
      "package-1",
    );
    expect(contractCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        tenantId: "tenant-1",
        travelPackageId: "package-1",
        commercialCurrency: "USD",
        payload: expect.objectContaining({
          reservationAmount: "0",
          reservationCurrencyCode: "USD",
        }),
      }),
    }));
  });

  it("rejects stale daily airfare before the Contract write while using the archive transaction", async () => {
    const {
      service,
      contractCreate,
      publishedTravelPackagePricing,
      airfareDailyAuthorities,
      noteTransaction,
    } = createArchiveService([holder]);
    const freshnessError = new ConflictException({
      code: "CONTRACT_AIRFARE_DAILY_FRESHNESS_REQUIRED",
      sourceTravelType: "TRAVEL_PACKAGE",
      sourceTravelId: "package-1",
      pendingAirfares: [{ costComponentId: "fare-1", title: "SJO-MAD" }],
    });
    airfareDailyAuthorities.assertTravelFreshInTransaction.mockRejectedValueOnce(
      freshnessError,
    );

    await expect(
      service.archiveContract(
        { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
        packageArchiveDto({ totalAmount: "100.00" }),
        [],
      ),
    ).rejects.toBe(freshnessError);

    expect(contractCreate).not.toHaveBeenCalled();
    expect(publishedTravelPackagePricing.readInTransaction).toHaveBeenCalledWith(
      noteTransaction,
      "tenant-1",
      "package-1",
    );
    expect(airfareDailyAuthorities.assertTravelFreshInTransaction).toHaveBeenCalledWith(
      noteTransaction,
      expect.objectContaining({
        tenantId: "tenant-1",
        sourceTravelType: "TRAVEL_PACKAGE",
        sourceTravelId: "package-1",
        now: expect.any(Date),
      }),
    );
  });

  it("calculates a Pricing-managed TravelPackage total from the published PER_PERSON price and all billable roles", async () => {
    const { service, contractCreate, publishedTravelPackagePricing } =
      createArchiveService([holder, companionOne, companionTwo, minor, minorTwo]);
    publishedTravelPackagePricing.readInTransaction.mockResolvedValue({
      kind: "PRICING_PUBLISHED",
      travelPackageId: "package-1",
      publicationId: "publication-1",
      costingProjectId: "project-1",
      pricingCalculationVersionId: "version-1",
      perPersonSellingPrice: "500.12345",
      currency: "USD",
      unitScope: "PER_PERSON",
      commercialFloorPrice: "400.00000",
    });

    await service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      packageArchiveDto({
        contractNumber: "CT-PRICING-AUTHORITY",
        totalAmount: "2500.61725",
        companions: [companionPayload(companionOne), companionPayload(companionTwo)],
        minors: [minorPayload(minor), minorPayload(minorTwo)],
      }),
      [],
    );

    expect(contractCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        participantCount: 5,
        commercialTotal: new Prisma.Decimal("2500.61725"),
        commercialCurrency: "USD",
        commercialPricingPublicationId: "publication-1",
        commercialPublishedPricePerPerson: new Prisma.Decimal("500.12345"),
      }),
    }));
  });

  it("retains each Pricing-published Contract authority when a later publication is used for a new Contract", async () => {
    const { service, contractCreate, publishedTravelPackagePricing } = createArchiveService([holder]);
    publishedTravelPackagePricing.readInTransaction.mockResolvedValueOnce(publishedPrice("500.12345"));

    await service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      packageArchiveDto({ contractNumber: "CT-PRICING-FIRST", totalAmount: undefined }),
      [],
    );

    publishedTravelPackagePricing.readInTransaction.mockResolvedValueOnce({
      ...publishedPrice("550.00000"),
      publicationId: "publication-2",
      pricingCalculationVersionId: "version-2",
    });
    await service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      packageArchiveDto({ contractNumber: "CT-PRICING-SECOND", totalAmount: undefined }),
      [],
    );

    const first = contractCreate.mock.calls[0][0].data;
    const second = contractCreate.mock.calls[1][0].data;
    expect(first).toEqual(expect.objectContaining({
      commercialPricingPublicationId: "publication-1",
      commercialPublishedPricePerPerson: new Prisma.Decimal("500.12345"),
      commercialTotal: new Prisma.Decimal("500.12345"),
    }));
    expect(second).toEqual(expect.objectContaining({
      commercialPricingPublicationId: "publication-2",
      commercialPublishedPricePerPerson: new Prisma.Decimal("550.00000"),
      commercialTotal: new Prisma.Decimal("550.00000"),
    }));
    expect(first.commercialPricingPublicationId).toBe("publication-1");
    expect(first.commercialPublishedPricePerPerson).toEqual(new Prisma.Decimal("500.12345"));
  });

  it("accepts a Pricing-managed Contract without a submitted total because the server calculates it", async () => {
    const { service, contractCreate, publishedTravelPackagePricing } = createArchiveService([holder]);
    publishedTravelPackagePricing.readInTransaction.mockResolvedValue(publishedPrice("500.00000"));

    await service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      packageArchiveDto({ contractNumber: "CT-PRICING-NO-PAYLOAD", totalAmount: undefined }),
      [],
    );

    expect(contractCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ commercialTotal: new Prisma.Decimal("500.00000") }),
    }));
  });

  it("continues to require a submitted total for a legacy TravelPackage", async () => {
    const { service, contractCreate } = createArchiveService([holder]);

    await expect(service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      packageArchiveDto({ contractNumber: "CT-LEGACY-NO-PAYLOAD", totalAmount: undefined }),
      [],
    )).rejects.toThrow("CONTRACT_COMMERCIAL_TOTAL_INVALID");

    expect(contractCreate).not.toHaveBeenCalled();
  });

  it("leaves archive-time Pricing authority null for non-PRICING_PUBLISHED Contracts", async () => {
    const { service, contractCreate } = createArchiveService([holder]);

    await service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      {
        contractNumber: "CT-LEGACY-AUTHORITY",
        clientFullName: holder.fullName,
        clientIdNumber: holder.idNumber,
        clientEmail: "holder@example.com",
        destination: "Destination",
        internalTripId: "internal-trip-1",
        paymentConditionType: "CASH",
        paymentMethod: "CARD",
        payloadJson: JSON.stringify({
          selectedCustomerId: holder.id,
          clientIdType: holder.idType,
          totalAmount: "100.00000",
          reservationAmount: "0",
        }),
      },
      [],
    );

    expect(contractCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        commercialPricingPublicationId: null,
        commercialPublishedPricePerPerson: null,
        commercialTotal: new Prisma.Decimal("100.00000"),
      }),
    }));
  });

  it("rejects a stale or client-edited total instead of persisting it", async () => {
    const { service, contractCreate, publishedTravelPackagePricing } = createArchiveService([holder]);
    publishedTravelPackagePricing.readInTransaction.mockResolvedValue(publishedPrice("550.00000"));

    await expect(service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      packageArchiveDto({ contractNumber: "CT-PRICING-STALE", totalAmount: "500.00000" }),
      [],
    )).rejects.toThrow("CONTRACT_COMMERCIAL_TOTAL_MISMATCH");

    expect(contractCreate).not.toHaveBeenCalled();
  });

  it("rejects a client currency that differs from published Pricing currency", async () => {
    const { service, contractCreate, publishedTravelPackagePricing } = createArchiveService([holder]);
    publishedTravelPackagePricing.readInTransaction.mockResolvedValue(publishedPrice("500.00000"));

    await expect(service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      packageArchiveDto({
        contractNumber: "CT-PRICING-CURRENCY",
        totalAmount: "500.00000",
        reservationCurrencyCode: "CRC",
      }),
      [],
    )).rejects.toThrow("CONTRACT_COMMERCIAL_CURRENCY_MISMATCH");

    expect(contractCreate).not.toHaveBeenCalled();
  });

  it("imports archive notes with resolved stable identities in one tenant-scoped batch", async () => {
    const { service, contractNoteCreateMany, noteTransaction } =
      createArchiveService([holder, companionOne, minor]);

    await service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      {
        contractNumber: "CT-NOTES",
        clientFullName: holder.fullName,
        clientIdNumber: holder.idNumber,
        clientEmail: "holder@example.com",
        destination: "Destination",
        contractHtml: "<html></html>",
        paymentConditionType: "CASH",
        paymentMethod: "BANK_TRANSFER",
        payloadJson: JSON.stringify({
          selectedCustomerId: holder.id,
          clientIdType: holder.idType,
          travelPackageId: "package-1",
          totalAmount: "750.00",
          reservationAmount: "0",
          companions: [companionPayload(companionOne)],
          minors: [{
            selectedCustomerId: minor.id,
            minorName: minor.fullName,
            minorId: minor.idNumber,
            minorIdType: minor.idType,
          }],
        }),
        notes: JSON.stringify([
          { passengerType: "HOLDER", passengerIndex: null, passengerName: "Ignored", note: "Holder note" },
          { passengerType: "COMPANION", passengerIndex: 0, passengerName: "Ignored", note: "Companion note" },
          { passengerType: "MINOR", passengerIndex: 0, passengerName: "Ignored", note: "Minor note" },
        ]),
      },
      [],
    );

    expect(noteTransaction.$executeRaw).toHaveBeenCalledTimes(2);
    expect(contractNoteCreateMany).toHaveBeenCalledTimes(1);
    expect(contractNoteCreateMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({ clientId: holder.id, travelPackageId: "package-1", passengerType: "HOLDER", passengerName: holder.fullName }),
        expect.objectContaining({ clientId: companionOne.id, travelPackageId: "package-1", passengerType: "COMPANION", passengerIndex: 0, passengerName: companionOne.fullName }),
        expect.objectContaining({ clientId: minor.id, travelPackageId: "package-1", passengerType: "MINOR", passengerIndex: 0, passengerName: minor.fullName }),
      ]),
    });
  });

  it("uses a tenant transaction for archive rollback cascades", async () => {
    const { service, jobDispatcher, noteTransaction, rollbackContractDelete } =
      createArchiveService([holder]);
    jobDispatcher.dispatch.mockRejectedValueOnce(new Error("QUEUE_UNAVAILABLE"));

    await expect(service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      {
        contractNumber: "CT-ROLLBACK",
        clientFullName: holder.fullName,
        clientIdNumber: holder.idNumber,
        clientEmail: "holder@example.com",
        destination: "Destination",
        internalTripId: "internal-trip-1",
        paymentConditionType: "CASH",
        paymentMethod: "BANK_TRANSFER",
        payloadJson: JSON.stringify({
          selectedCustomerId: holder.id,
          clientIdType: holder.idType,
          totalAmount: "100.00",
          reservationAmount: "0",
        }),
      },
      [],
    )).rejects.toThrow("No se pudo enviar el contrato para procesamiento.");

    expect(noteTransaction.$executeRaw).toHaveBeenCalledTimes(2);
    expect(rollbackContractDelete).toHaveBeenCalledWith({
      where: { id: "contract-1", tenantId: "tenant-1" },
    });
  });

  it("rejects a contract for a travel whose commercial price is still pending", async () => {
    const { service, contractCreate, publishedTravelPackagePricing } = createArchiveService([holder]);
    publishedTravelPackagePricing.readInTransaction.mockRejectedValue(new Error("Este viaje aún no tiene un precio comercial publicado."));

    await expect(service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      {
        contractNumber: "CT-PENDING",
        clientFullName: holder.fullName,
        clientIdNumber: holder.idNumber,
        clientEmail: "holder@example.com",
        destination: "Destination",
        contractHtml: "<html></html>",
        paymentConditionType: "CASH",
        paymentMethod: "BANK_TRANSFER",
        payloadJson: JSON.stringify({ selectedCustomerId: holder.id, clientIdType: holder.idType, travelPackageId: "package-1", totalAmount: "750.00", reservationAmount: "0" }),
      },
      [],
    )).rejects.toThrow("Este viaje aún no tiene un precio comercial publicado.");
    expect(contractCreate).not.toHaveBeenCalled();
  });

  it("rejects positive reservations without an authoritative commercial currency", async () => {
    const { service, contractCreate } = createArchiveService([holder]);

    await expect(service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      {
        contractNumber: "CT-NO-SOURCE",
        clientFullName: holder.fullName,
        clientIdNumber: holder.idNumber,
        clientEmail: "holder@example.com",
        destination: "Destination",
        contractHtml: "<html></html>",
        paymentConditionType: "CASH",
        paymentMethod: "BANK_TRANSFER",
        payloadJson: JSON.stringify({
          selectedCustomerId: holder.id,
          clientIdType: holder.idType,
          totalAmount: "250.00",
          reservationAmount: "0",
          reservationCurrencyCode: "USD",
        }),
      },
      [],
    )).rejects.toThrow("CONTRACT_COMMERCIAL_CURRENCY_UNAVAILABLE");
    expect(contractCreate).not.toHaveBeenCalled();
  });

  it.each([
    ["internal trip", { internalTripId: "foreign-trip", payloadJson: JSON.stringify({ selectedCustomerId: holder.id, clientIdType: holder.idType, totalAmount: "100" }) }],
    ["travel package", { contractHtml: "<html></html>", payloadJson: JSON.stringify({ selectedCustomerId: holder.id, clientIdType: holder.idType, travelPackageId: "foreign-package", totalAmount: "100" }) }],
  ])("rejects a client-selected %s outside the Contract tenant", async (_label, source) => {
    const { service, contractCreate } = createArchiveService([holder]);
    await expect(service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      {
        contractNumber: "CT-FOREIGN",
        clientFullName: holder.fullName,
        clientIdNumber: holder.idNumber,
        clientEmail: "holder@example.com",
        destination: "Destination",
        paymentConditionType: "CASH",
        paymentMethod: "BANK_TRANSFER",
        ...source,
      },
      [],
    )).rejects.toThrow(/no existe o no pertenece/);
    expect(contractCreate).not.toHaveBeenCalled();
  });

  it("persists CREDIT with the agreed date-only payment deadline", async () => {
    const { service, contractCreate } = createArchiveService([holder]);

    await service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      {
        contractNumber: "CT-CREDIT",
        clientFullName: holder.fullName,
        clientIdNumber: holder.idNumber,
        clientEmail: "holder@example.com",
        destination: "Destination",
        internalTripId: "internal-trip-1",
        paymentConditionType: "CREDIT",
        paymentMethod: "MOBILE_TRANSFER",
        payloadJson: JSON.stringify({
          selectedCustomerId: holder.id,
          clientIdType: holder.idType,
          totalAmount: "900.50",
          reservationAmount: "100.00",
          paymentDueDate: "2026-12-10",
        }),
      },
      [],
    );

    expect(contractCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        paymentConditionType: "CREDIT",
        paymentDueDate: new Date("2026-12-10T00:00:00.000Z"),
        commercialTaxTreatment: "TAX_INCLUDED",
      }),
    }));
  });

  it("rejects CREDIT without a valid agreed due date", async () => {
    const { service, contractCreate } = createArchiveService([holder]);

    await expect(service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      {
        contractNumber: "CT-CREDIT-NO-DATE",
        clientFullName: holder.fullName,
        clientIdNumber: holder.idNumber,
        clientEmail: "holder@example.com",
        destination: "Destination",
        internalTripId: "internal-trip-1",
        paymentConditionType: "CREDIT",
        paymentMethod: "BANK_TRANSFER",
        payloadJson: JSON.stringify({
          selectedCustomerId: holder.id,
          clientIdType: holder.idType,
          totalAmount: "900.50",
          reservationAmount: "100.00",
        }),
      },
      [],
    )).rejects.toThrow("CONTRACT_PAYMENT_DUE_DATE_INVALID");
    expect(contractCreate).not.toHaveBeenCalled();
  });

  it.each([undefined, "", "NaN", "-1", "1.123456"])(
    "rejects invalid authoritative total %p",
    async (totalAmount) => {
      const { service, contractCreate } = createArchiveService([holder]);
      await expect(service.archiveContract(
        { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
        {
          contractNumber: "CT-BAD-TOTAL",
          clientFullName: holder.fullName,
          clientIdNumber: holder.idNumber,
          clientEmail: "holder@example.com",
          destination: "Destination",
          internalTripId: "internal-trip-1",
          paymentConditionType: "CASH",
          paymentMethod: "BANK_TRANSFER",
          payloadJson: JSON.stringify({
            selectedCustomerId: holder.id,
            clientIdType: holder.idType,
            totalAmount,
          }),
        },
        [],
      )).rejects.toThrow("CONTRACT_COMMERCIAL_TOTAL_INVALID");
      expect(contractCreate).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["missing", undefined, "CONTRACT_CREDIT_RESERVATION_REQUIRED"],
    ["zero", "0", "CONTRACT_CREDIT_RESERVATION_REQUIRED"],
    ["equal to total", "100", "CONTRACT_CREDIT_RESERVATION_MUST_BE_LESS_THAN_TOTAL"],
    ["greater than total", "100.01", "CONTRACT_CREDIT_RESERVATION_MUST_BE_LESS_THAN_TOTAL"],
  ])("rejects CREDIT with a %s reservation", async (_label, reservationAmount, errorCode) => {
    const { service, contractCreate } = createArchiveService([holder]);
    await expect(service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      {
        contractNumber: "CT-CREDIT-RESERVATION",
        clientFullName: holder.fullName,
        clientIdNumber: holder.idNumber,
        clientEmail: "holder@example.com",
        destination: "Destination",
        internalTripId: "internal-trip-1",
        paymentConditionType: "CREDIT",
        paymentMethod: "BANK_TRANSFER",
        payloadJson: JSON.stringify({
          selectedCustomerId: holder.id,
          clientIdType: holder.idType,
          totalAmount: "100",
          reservationAmount,
          paymentDueDate: "2026-12-10",
        }),
      },
      [],
    )).rejects.toThrow(errorCode);
    expect(contractCreate).not.toHaveBeenCalled();
  });

  it("rejects CASH with a positive reservation instead of creating a partial payment", async () => {
    const { service, contractCreate } = createArchiveService([holder]);
    await expect(service.archiveContract(
      { id: "agent-1", email: "agent@example.com", fullName: "Agent", tenantId: "tenant-1" },
      {
        contractNumber: "CT-CASH-PARTIAL",
        clientFullName: holder.fullName,
        clientIdNumber: holder.idNumber,
        clientEmail: "holder@example.com",
        destination: "Destination",
        internalTripId: "internal-trip-1",
        paymentConditionType: "CASH",
        paymentMethod: "CARD",
        payloadJson: JSON.stringify({
          selectedCustomerId: holder.id,
          clientIdType: holder.idType,
          totalAmount: "100",
          reservationAmount: "1",
        }),
      },
      [],
    )).rejects.toThrow("CONTRACT_CASH_RESERVATION_NOT_ALLOWED");
    expect(contractCreate).not.toHaveBeenCalled();
  });

  it("resolves existing minors without retaining an archive-time Customer creation path", async () => {
    const { service, client } = createService([holder, minor]);

    const result = await service.resolveArchiveParticipants(
      holder.tenantId,
      holderPayload(),
      [],
      [
        {
          minorName: minor.fullName,
          minorId: minor.idNumber,
          minorIdType: minor.idType,
        },
      ],
    );

    expect(result.enrichedMinors[0].selectedCustomerId).toBe(minor.id);
    expect(client.create).not.toHaveBeenCalled();
    expect(client.update).not.toHaveBeenCalled();
  });

  it("keeps legacy minors without idType working when exactly one existing Customer matches", async () => {
    const { service } = createService([holder, minor]);

    const result = await service.resolveArchiveParticipants(
      holder.tenantId,
      holderPayload(),
      [],
      [
        {
          minorName: minor.fullName,
          minorId: minor.idNumber,
        },
      ],
    );

    expect(result.enrichedMinors[0].selectedCustomerId).toBe(minor.id);
  });
});
