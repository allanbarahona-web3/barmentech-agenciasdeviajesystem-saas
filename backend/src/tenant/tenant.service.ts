import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { UpdateTenantConfigDto } from './dto/update-tenant-config.dto';
import {
  DEFAULT_TENANT_TIME_ZONE,
  normalizeTenantTimeZone,
} from '../common/utils/tenant-timezone';
import {
  normalizeTenantQuotationDisclaimer,
  resolveTenantQuotationDisclaimer,
} from './tenant-quotation-disclaimer';
import * as sharp from 'sharp';

export interface ResolvedTenant {
  id: string;
  name: string;
  subdomain: string | null;
  customDomain: string | null;
  contractPrefix: string;
  isActive: boolean;
  // Suspension info
  suspendedAt: Date | null;
  suspendReason: string | null;
  // Branding assets
  logoUrl: string | null;
  signatureUrl: string | null;
  emailLogoUrl: string | null;
  primaryColor: string | null;
  secondaryColor: string | null;
  // Contact information
  contactPhone: string | null;
  contactWhatsApp: string | null;
  contactEmail: string | null;
  businessAddress: string | null;
  // Legal information
  legalName: string | null;
  legalId: string | null;
  representativeName: string | null;
  representativeId: string | null;
  representativeTitle: string | null;
  representativeMaritalStatus: string | null;
  representativeAddress: string | null;
  representativePowers: string | null;
  // Currency settings for internal tours
  preferredCurrency: string;
}

function normalizeAccountingCurrencyCode(value: string | null | undefined): string | null {
  if (value === undefined || value === null || value.trim() === '') return null;
  const normalized = value.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalized)) {
    throw new BadRequestException('TENANT_ACCOUNTING_CURRENCY_INVALID');
  }
  return normalized;
}

@Injectable()
export class TenantService {
  private readonly logger = new Logger(TenantService.name);
  private readonly allowedImageMimeTypes = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/jpg',
  ]);
  private readonly maxImageSizeBytes = 5 * 1024 * 1024; // 5MB

  constructor(
    private prisma: PrismaService,
    private configService: ConfigService,
    private readonly storageService: StorageService,
  ) {}

  /**
   * Resuelve el tenant basándose en el host de la solicitud.
   * Prioridad:
   * 1. customDomain (ej: system.viajesalmanova.com)
   * 2. subdomain (ej: almanova.app.com)
    * 3. localhost:3001 → tenant configurable (fallback para desarrollo)
   */
  async resolveTenant(host: string): Promise<ResolvedTenant> {
    // Extraer dominio limpio (sin puerto)
    const cleanHost = host.split(':')[0].toLowerCase();

    // 1. Intentar por customDomain exacto
    let tenant = await this.prisma.tenant.findUnique({
      where: { customDomain: cleanHost },
    });

    if (tenant) {
      return tenant;
    }

    // 2. Intentar por subdomain (extraer primera parte antes del primer punto)
    const subdomainMatch = cleanHost.match(/^([^.]+)\./);
    if (subdomainMatch) {
      const subdomain = subdomainMatch[1];
      tenant = await this.prisma.tenant.findUnique({
        where: { subdomain },
      });

      if (tenant) {
        return tenant;
      }
    }

    // 3. Fallback SOLO para localhost sin subdomain (desarrollo)
    if (cleanHost === 'localhost' || cleanHost === '127.0.0.1') {
      const preferredSubdomain =
        this.configService.get<string>('DEV_DEFAULT_TENANT_SUBDOMAIN', '').trim().toLowerCase() ||
        this.configService.get<string>('DEFAULT_TENANT_SUBDOMAIN', '').trim().toLowerCase();

      if (preferredSubdomain) {
        tenant = await this.prisma.tenant.findUnique({
          where: { subdomain: preferredSubdomain },
        });

        if (tenant) {
          return tenant;
        }

        this.logger.warn(
          `⚠️  No existe tenant con subdomain '${preferredSubdomain}'. Se intentará usar el primer tenant activo.`,
        );
      }

      // Fallback final: primer tenant activo en orden de creación
      this.logger.debug(
        'Fallback local: usando el primer tenant activo.',
      );
      tenant = await this.prisma.tenant.findFirst({
        where: { isActive: true },
        orderBy: { createdAt: 'asc' },
      });

      if (tenant) {
        return tenant;
      }
    }

    // No se pudo resolver
    throw new NotFoundException(
      `No se encontró un tenant para el dominio: ${cleanHost}`,
    );
  }

  /**
   * Obtiene un tenant por ID (usado por guards para validar JWT)
   */
  async getTenantById(tenantId: string): Promise<ResolvedTenant | null> {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
    });

    return tenant;
  }

  /**
   * 🚫 Lista de dominios genéricos no permitidos para emails empresariales
   */
  private readonly GENERIC_EMAIL_DOMAINS = [
    'gmail.com',
    'hotmail.com',
    'outlook.com',
    'yahoo.com',
    'live.com',
    'icloud.com',
    'protonmail.com',
    'aol.com',
    'mail.com',
    'zoho.com',
    'yandex.com',
    'gmx.com',
  ];

  /**
   * Valida que un email NO use un dominio genérico
   */
  private validateBusinessEmail(email: string | null | undefined): void {
    if (!email) {
      return; // Emails opcionales, no validar si está vacío
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail.includes('@')) {
      throw new BadRequestException('Email inválido');
    }

    const domain = normalizedEmail.split('@')[1];
    
    if (this.GENERIC_EMAIL_DOMAINS.includes(domain)) {
      throw new BadRequestException({
        message: 'No se permiten emails con dominios genéricos',
        code: 'GENERIC_EMAIL_BLOCKED',
        domain: domain,
        hint: 'Usa un email con dominio empresarial propio (ej: info@tuempresa.com)',
      });
    }
  }

  /**
   * Verifica que un tenant esté activo
   */
  async validateTenantIsActive(tenantId: string): Promise<void> {
    const tenant = await this.getTenantById(tenantId);

    if (!tenant) {
      throw new NotFoundException(`Tenant no encontrado: ${tenantId}`);
    }

    if (!tenant.isActive) {
      throw new NotFoundException(
        `El tenant ${tenant.name} está desactivado`,
      );
    }
  }

  /**
   * 📋 Obtener configuración del tenant (para ADMIN)
   */
  async getTenantConfig(tenantId: string) {
    const [tenant, billingConfiguration] = await Promise.all([
      this.prisma.tenant.findUnique({
        where: { id: tenantId },
        select: {
          id: true,
          name: true,
          subdomain: true,
          customDomain: true,
          contractPrefix: true,
          logoUrl: true,
          signatureUrl: true,
          emailLogoUrl: true,
          fromEmail: true,
          replyToEmail: true,
          emailVerified: true,
          primaryColor: true,
          secondaryColor: true,
          quotationDisclaimer: true,
          contactPhone: true,
          contactWhatsApp: true,
          contactEmail: true,
          businessAddress: true,
          websiteUrl: true,
          legalName: true,
          legalId: true,
          representativeName: true,
          representativeId: true,
          representativeTitle: true,
          representativeMaritalStatus: true,
          representativeAddress: true,
          representativePowers: true,
        },
      }),
      this.accountingConfiguration().findUnique({
        where: { tenantId },
        select: { accountingCurrencyCode: true, fiscalTimezone: true },
      }),
    ]);

    if (!tenant) {
      throw new NotFoundException('Tenant no encontrado');
    }

    return {
      ...tenant,
      quotationDisclaimer: resolveTenantQuotationDisclaimer(
        tenant.quotationDisclaimer,
      ),
      accountingCurrencyCode: billingConfiguration?.accountingCurrencyCode ?? null,
      timeZone: billingConfiguration?.fiscalTimezone ?? DEFAULT_TENANT_TIME_ZONE,
    };
  }

  /**
   * 🎨 Actualizar configuración del tenant (colores y datos legales)
   */
  async updateTenantConfig(tenantId: string, dto: UpdateTenantConfigDto) {
    // Extraer campos de email
    const {
      fromEmail,
      replyToEmail,
      accountingCurrencyCode,
      timeZone,
      quotationDisclaimer,
    } = dto;
    const normalizedQuotationDisclaimer =
      quotationDisclaimer === undefined
        ? undefined
        : normalizeTenantQuotationDisclaimer(quotationDisclaimer);

    const normalizedTimeZone =
      timeZone === undefined ? undefined : normalizeTenantTimeZone(timeZone);
    if (timeZone !== undefined && normalizedTimeZone === null) {
      throw new BadRequestException('TENANT_TIMEZONE_INVALID');
    }

    // � Validar que no sean emails genéricos
    this.validateBusinessEmail(fromEmail);
    this.validateBusinessEmail(replyToEmail);

    // �🔍 Obtener tenant actual para detectar cambios en emails
    const currentTenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        name: true,
        fromEmail: true,
        replyToEmail: true,
        emailVerified: true,
      },
    });

    if (!currentTenant) {
      throw new NotFoundException('Tenant no encontrado');
    }

    // 🔐 Detectar cambios en los emails
    const fromEmailChanged =
      fromEmail !== undefined && fromEmail !== currentTenant.fromEmail;
    const replyToEmailChanged =
      replyToEmail !== undefined &&
      replyToEmail !== currentTenant.replyToEmail;

    const emailsChanged = fromEmailChanged || replyToEmailChanged;

    // 📧 Si cambiaron los emails, invalidar verificación
    let shouldInvalidateVerification = false;
    if (emailsChanged && currentTenant.emailVerified) {
      shouldInvalidateVerification = true;
      this.logger.warn(
        `⚠️ Emails modificados para tenant ${currentTenant.name}. Requiere nueva verificación.`,
      );
    }

    const updated = await this.prisma.tenant.update({
      where: { id: tenantId },
      data: {
        primaryColor: dto.primaryColor,
        secondaryColor: dto.secondaryColor,
        ...(quotationDisclaimer !== undefined && {
          quotationDisclaimer: normalizedQuotationDisclaimer,
        }),
        // Actualizar emails solo si están presentes (undefined = no cambiar, null = borrar)
        ...(fromEmail !== undefined && { fromEmail: fromEmail }),
        ...(replyToEmail !== undefined && { replyToEmail: replyToEmail }),
        // 🔓 Invalidar verificación si cambiaron los emails
        emailVerified: shouldInvalidateVerification
          ? false
          : currentTenant.emailVerified,
        // 📞 Información de contacto
        contactPhone: dto.contactPhone,
        contactWhatsApp: dto.contactWhatsApp,
        ...(dto.contactEmail !== undefined && { contactEmail: dto.contactEmail }),
        businessAddress: dto.businessAddress,
        websiteUrl: dto.websiteUrl,
        // 📋 Datos legales
        legalName: dto.legalName,
        legalId: dto.legalId,
        representativeName: dto.representativeName,
        representativeId: dto.representativeId,
        representativeTitle: dto.representativeTitle,
        representativeMaritalStatus: dto.representativeMaritalStatus,
        representativeAddress: dto.representativeAddress,
        representativePowers: dto.representativePowers,
      },
      select: {
        id: true,
        name: true,
        primaryColor: true,
        secondaryColor: true,
        quotationDisclaimer: true,
        fromEmail: true,
        replyToEmail: true,
        emailVerified: true,
        websiteUrl: true,
        legalName: true,
      },
    });

    const normalizedAccountingCurrencyCode = normalizeAccountingCurrencyCode(accountingCurrencyCode);
    if (accountingCurrencyCode !== undefined || timeZone !== undefined) {
      const billingConfigurationUpdate = {
        ...(accountingCurrencyCode !== undefined && {
          accountingCurrencyCode: normalizedAccountingCurrencyCode,
        }),
        ...(normalizedTimeZone !== undefined && {
          fiscalTimezone: normalizedTimeZone,
        }),
      };
      await this.accountingConfiguration().upsert({
        where: { tenantId },
        create: { tenantId, ...billingConfigurationUpdate },
        update: billingConfigurationUpdate,
      });
    }

    if (shouldInvalidateVerification) {
      this.logger.log(
        `🔓 Verificación invalidada para tenant: ${updated.name}. Requiere nueva aprobación del super admin.`,
      );
    }

    this.logger.log(`✅ Configuración actualizada para tenant: ${updated.name}`);
    return {
      ...updated,
      quotationDisclaimer: resolveTenantQuotationDisclaimer(
        updated.quotationDisclaimer,
      ),
      accountingCurrencyCode:
        accountingCurrencyCode === undefined
          ? undefined
          : normalizedAccountingCurrencyCode,
      timeZone: normalizedTimeZone,
    };
  }

  /** Isolates generated-client compatibility for the additive accounting setting. */
  private accountingConfiguration() {
    return this.prisma.tenantBillingConfiguration as unknown as {
      findUnique(input: unknown): Promise<{
        accountingCurrencyCode: string | null;
        fiscalTimezone: string;
      } | null>;
      upsert(input: unknown): Promise<unknown>;
    };
  }

  /**
   * 🖼️ Subir asset del tenant (logo o firma)
   */
  async uploadTenantAsset(
    tenantId: string,
    assetType: 'logo' | 'signature',
    file: {
      buffer: Buffer;
      mimetype: string;
      originalname: string;
      size: number;
    },
  ) {
    // Validaciones
    if (!this.allowedImageMimeTypes.has(file.mimetype)) {
      throw new BadRequestException(
        `Tipo de archivo no permitido. Solo se aceptan: ${Array.from(this.allowedImageMimeTypes).join(', ')}`,
      );
    }

    if (file.size > this.maxImageSizeBytes) {
      throw new BadRequestException(
        `El archivo es demasiado grande. Máximo ${Math.floor(this.maxImageSizeBytes / (1024 * 1024))} MB`,
      );
    }

    // Obtener tenant
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, subdomain: true, name: true },
    });

    if (!tenant || !tenant.subdomain) {
      throw new NotFoundException('Tenant no encontrado');
    }

    // Convertir a WebP para optimizar (para uso en web)
    const processedFile = await this.convertImageToWebP(file);

    // Construir rutas en Spaces
    const appEnv = this.configService.get<string>('APP_ENV', 'dev');
    const category = assetType === 'logo' ? 'logos' : 'signatures';
    
    // WebP para web (optimizado)
    const webpFilename = `${assetType}.webp`;
    const webpObjectKey = `${appEnv}/${tenant.subdomain}/${category}/${webpFilename}`;
    
    // Original para emails (compatible)
    const emailExt = file.mimetype === 'image/png' ? 'png' : 'jpg';
    const emailFilename = `${assetType}-email.${emailExt}`;
    const emailObjectKey = `${appEnv}/${tenant.subdomain}/${category}/${emailFilename}`;

    // Subir ambas versiones a Spaces
    await Promise.all([
      // WebP optimizado para web
      this.uploadToSpaces({
        objectKey: webpObjectKey,
        contentType: processedFile.mimetype,
        body: processedFile.buffer,
      }),
      // Original para emails
      this.uploadToSpaces({
        objectKey: emailObjectKey,
        contentType: file.mimetype,
        body: file.buffer,
      }),
    ]);

    // Construir URLs públicas con CDN
    const cfg = this.storageService.getConfig();
    const webpUrl = `https://${cfg.bucket}.${cfg.region}.cdn.digitaloceanspaces.com/${webpObjectKey}`;
    const emailUrl = `https://${cfg.bucket}.${cfg.region}.cdn.digitaloceanspaces.com/${emailObjectKey}`;

    // Actualizar en BD
    const fieldName = assetType === 'logo' ? 'logoUrl' : 'signatureUrl';
    const updated = await this.prisma.tenant.update({
      where: { id: tenantId },
      data: {
        [fieldName]: webpUrl,
        // Si subimos logo, usar versión original para emails (compatible)
        ...(assetType === 'logo' ? { emailLogoUrl: emailUrl } : {}),
      },
      select: {
        id: true,
        name: true,
        logoUrl: true,
        signatureUrl: true,
        emailLogoUrl: true,
      },
    });

    this.logger.log(`✅ ${assetType} subido para tenant: ${tenant.name}`);
    this.logger.log(`   Web (WebP): ${webpUrl}`);
    if (assetType === 'logo') {
      this.logger.log(`   Email (${emailExt.toUpperCase()}): ${emailUrl}`);
    }

    return {
      success: true,
      assetType,
      url: webpUrl,
      emailUrl: assetType === 'logo' ? emailUrl : undefined,
      tenant: updated,
    };
  }

  /**
   * 🗑️ Eliminar asset del tenant (logo o firma)
   */
  async deleteTenantAsset(tenantId: string, assetType: 'logo' | 'signature') {
    // Obtener tenant
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        subdomain: true,
        name: true,
        logoUrl: true,
        signatureUrl: true,
      },
    });

    if (!tenant || !tenant.subdomain) {
      throw new NotFoundException('Tenant no encontrado');
    }

    // Verificar si existe el asset
    const currentUrl = assetType === 'logo' ? tenant.logoUrl : tenant.signatureUrl;
    if (!currentUrl) {
      throw new BadRequestException(`No hay ${assetType} configurado para eliminar`);
    }

    // Construir rutas en Spaces
    const appEnv = this.configService.get<string>('APP_ENV', 'dev');
    const category = assetType === 'logo' ? 'logos' : 'signatures';
    
    // WebP para web
    const webpFilename = `${assetType}.webp`;
    const webpObjectKey = `${appEnv}/${tenant.subdomain}/${category}/${webpFilename}`;
    
    // Versión email (PNG/JPG)
    const emailPngKey = `${appEnv}/${tenant.subdomain}/${category}/${assetType}-email.png`;
    const emailJpgKey = `${appEnv}/${tenant.subdomain}/${category}/${assetType}-email.jpg`;

    // Eliminar de Spaces (ambas versiones)
    const deletePromises = [
      this.deleteFromSpaces(webpObjectKey),
      this.deleteFromSpaces(emailPngKey).catch(() => {}), // Puede no existir
      this.deleteFromSpaces(emailJpgKey).catch(() => {}), // Puede no existir
    ];

    try {
      await Promise.all(deletePromises);
      this.logger.log(`🗑️ Archivos eliminados de Spaces: ${webpObjectKey}`);
    } catch (error) {
      this.logger.warn(`⚠️ No se pudo eliminar de Spaces (puede no existir): ${error instanceof Error ? error.message : String(error)}`);
      // Continuar para limpiar la BD de todas formas
    }

    // Actualizar en BD (set null)
    const fieldName = assetType === 'logo' ? 'logoUrl' : 'signatureUrl';
    const updated = await this.prisma.tenant.update({
      where: { id: tenantId },
      data: {
        [fieldName]: null,
        // Si eliminamos logo, también limpiar emailLogoUrl
        ...(assetType === 'logo' ? { emailLogoUrl: null } : {}),
      },
      select: {
        id: true,
        name: true,
        logoUrl: true,
        signatureUrl: true,
        emailLogoUrl: true,
      },
    });

    this.logger.log(`✅ ${assetType} eliminado para tenant: ${tenant.name}`);

    return {
      success: true,
      message: `${assetType} eliminado exitosamente`,
      tenant: updated,
    };
  }

  // Helpers privados

  private async uploadToSpaces(params: {
    objectKey: string;
    contentType: string;
    body: Buffer;
  }): Promise<void> {
    await this.storageService.uploadObject(params);
  }

  private async deleteFromSpaces(objectKey: string): Promise<void> {
    await this.storageService.deleteObject(objectKey);
  }

  private async convertImageToWebP(params: {
    buffer: Buffer;
    mimetype: string;
    originalname: string;
    size: number;
  }): Promise<{
    buffer: Buffer;
    mimetype: string;
    originalname: string;
    size: number;
  }> {
    // Si ya es PDF o WebP, no convertir
    if (params.mimetype === 'application/pdf' || params.mimetype === 'image/webp') {
      return params;
    }

    // Si es imagen JPEG/PNG, convertir a WebP
    if (params.mimetype === 'image/jpeg' || params.mimetype === 'image/png' || params.mimetype === 'image/jpg') {
      try {
        const webpBuffer = await sharp(params.buffer)
          .webp({ quality: 85 })
          .toBuffer();

        const newName = params.originalname.replace(/\.(jpe?g|png)$/i, '.webp');

        this.logger.debug(
          `✅ Imagen convertida a WebP: ${params.originalname} (${params.size} bytes) → ${newName} (${webpBuffer.length} bytes)`,
        );

        return {
          buffer: webpBuffer,
          mimetype: 'image/webp',
          originalname: newName,
          size: webpBuffer.length,
        };
      } catch (error) {
        this.logger.error('❌ Error al convertir imagen a WebP', error);
        throw new BadRequestException('Error al procesar la imagen');
      }
    }

    // Tipo no soportado
    this.logger.warn(`⚠️ Tipo ${params.mimetype} no se convierte, usando original`);
    return params;
  }
}
