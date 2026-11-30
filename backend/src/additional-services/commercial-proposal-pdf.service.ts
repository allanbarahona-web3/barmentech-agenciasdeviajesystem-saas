import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CommercialProposalPdfMapper } from "./commercial-proposal-pdf.mapper";
import {
  CommercialProposalPdfCompanyDto,
  CommercialProposalPdfDto,
  CommercialProposalPreviewDto,
} from "./dto";
import type { AdditionalServiceOrderRecord } from "./repositories";
import { commercialProposalTemplate } from "./templates";
import { TenantService } from "../tenant/tenant.service";
import { DocumentPdfService } from "../documents/document-pdf.service";
import {
  GENERATED_DOCUMENT_OWNER_TYPES,
  GENERATED_DOCUMENT_TYPES,
  GENERATED_DOCUMENT_VARIANTS,
  GeneratedDocumentRecord,
  GeneratedDocumentsService,
} from "../generated-documents";
import { StorageService } from "../storage/storage.service";
import { CommercialProposalStatus } from "./enums";
import { resolveTenantTimeZone } from "../common/utils/tenant-timezone";
import { resolveTenantQuotationDisclaimer } from "../tenant/tenant-quotation-disclaimer";
import {
  ADDITIONAL_SERVICES_REPOSITORY,
  AdditionalServicesRepository,
} from "./repositories";

@Injectable()
export class CommercialProposalPdfService {
  constructor(
    private readonly mapper: CommercialProposalPdfMapper,
    private readonly tenantService: TenantService,
    private readonly documentPdfService: DocumentPdfService,
    private readonly storageService: StorageService,
    private readonly generatedDocumentsService: GeneratedDocumentsService,
    private readonly configService: ConfigService,
    @Inject(ADDITIONAL_SERVICES_REPOSITORY)
    private readonly additionalServicesRepository: AdditionalServicesRepository,
  ) {}

  async prepareDocument(
    order: AdditionalServiceOrderRecord,
    tenantId: string,
    generatedAt: Date = new Date(),
  ): Promise<CommercialProposalPdfDto> {
    const settings = await this.tenantService.getTenantConfig(tenantId);
    const company: CommercialProposalPdfCompanyDto = {
      name: settings.name,
      legalId: settings.legalId,
      contactEmail: settings.contactEmail,
      contactPhone: settings.contactPhone,
      businessAddress: settings.businessAddress,
      primaryColor: settings.primaryColor,
      logoSrc: settings.logoUrl,
    };

    return this.mapper.map(
      order,
      company,
      generatedAt,
      resolveTenantTimeZone(settings.timeZone),
      resolveTenantQuotationDisclaimer(settings.quotationDisclaimer),
    );
  }

  renderHtml(document: CommercialProposalPdfDto): string {
    return commercialProposalTemplate(document);
  }

  async renderPdf(
    order: AdditionalServiceOrderRecord,
    tenantId: string,
    generatedAt: Date = new Date(),
  ): Promise<Buffer> {
    const document = await this.prepareDocument(order, tenantId, generatedAt);
    const html = this.renderHtml(document);
    const { pdfBuffer } = await this.documentPdfService.renderDocumentToBuffer(
      html,
    );
    return pdfBuffer;
  }

  async persist(
    order: AdditionalServiceOrderRecord,
    tenantId: string,
  ): Promise<GeneratedDocumentRecord> {
    if (order.tenantId !== tenantId) {
      throw new ForbiddenException(
        "The commercial proposal does not belong to the authenticated tenant.",
      );
    }
    const generatedAt = new Date();
    const pdfBuffer = await this.renderPdf(order, tenantId, generatedAt);
    const settings = await this.tenantService.getTenantConfig(tenantId);
    const appEnv = this.sanitizePathSegment(
      this.configService.get<string>("APP_ENV", "dev"),
    );
    const tenantSubdomain = this.sanitizePathSegment(
      settings.subdomain || "unknown",
    );
    const orderNumber = this.sanitizePathSegment(order.orderNumber);
    const objectKey = `${appEnv}/${tenantSubdomain}/additional-services/proposals/${orderNumber}/proposal.pdf`;

    await this.storageService.uploadObject({
      objectKey,
      contentType: "application/pdf",
      body: pdfBuffer,
    });

    const document = await this.generatedDocumentsService.register({
      tenantId,
      ownerType: GENERATED_DOCUMENT_OWNER_TYPES.ADDITIONAL_SERVICE_ORDER,
      ownerId: order.id,
      documentType: GENERATED_DOCUMENT_TYPES.COMMERCIAL_PROPOSAL,
      variant: GENERATED_DOCUMENT_VARIANTS.GENERATED,
      objectKey,
      fileName: "proposal.pdf",
      mimeType: "application/pdf",
      size: pdfBuffer.length,
    });
    if (
      order.commercialStatus === null ||
      order.commercialStatus === undefined ||
      order.commercialStatus === CommercialProposalStatus.DRAFT
    ) {
      await this.additionalServicesRepository.updateOrderDelivery(
        tenantId,
        order.id,
        { commercialStatus: CommercialProposalStatus.PDF_GENERATED },
      );
    }
    return document;
  }

  async getPersistedPreview(
    order: AdditionalServiceOrderRecord,
    tenantId: string,
  ): Promise<CommercialProposalPreviewDto> {
    if (order.tenantId !== tenantId) {
      throw new ForbiddenException(
        "The commercial proposal does not belong to the authenticated tenant.",
      );
    }

    const document = await this.generatedDocumentsService.findLatest({
      tenantId,
      ownerType: GENERATED_DOCUMENT_OWNER_TYPES.ADDITIONAL_SERVICE_ORDER,
      ownerId: order.id,
      documentType: GENERATED_DOCUMENT_TYPES.COMMERCIAL_PROPOSAL,
      variant: GENERATED_DOCUMENT_VARIANTS.GENERATED,
      version: 1,
    });
    if (!document) {
      throw new NotFoundException(
        "No persisted commercial proposal PDF exists for this order.",
      );
    }

    const expiresInSeconds = 900;
    const url = await this.generatedDocumentsService.getSignedUrl(
      tenantId,
      document.id,
      expiresInSeconds,
    );

    return {
      id: document.id,
      fileName: document.fileName,
      mimeType: document.mimeType,
      size: document.size,
      createdAt: document.createdAt,
      updatedAt: document.updatedAt,
      url,
      expiresInSeconds,
    };
  }

  private sanitizePathSegment(value: string): string {
    return String(value || "unknown")
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "unknown";
  }
}
