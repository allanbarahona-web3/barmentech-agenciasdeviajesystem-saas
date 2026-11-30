import type { CommercialProposalPdfDto } from "../dto";
import {
  AdditionalServiceCurrency,
  AdditionalServiceTravelType,
  PaymentConditionType,
  PaymentTermUnit,
} from "../enums";
import { commercialProposalTemplate } from "./commercial-proposal.template";

describe("commercialProposalTemplate", () => {
  it("renders the complete customer-facing proposal from the public DTO", () => {
    const html = commercialProposalTemplate(buildProposal());

    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Viajes &amp; Compañía");
    expect(html).toContain("COTIZACIÓN DE SERVICIOS ADICIONALES");
    expect(html).toContain("AS-2026-0042");
    expect(html).toContain("Ana &lt;Cliente&gt;");
    expect(html).toContain("Europa 2026");
    expect(html).toContain("España");
    expect(html).toContain("01/10/2026");
    expect(html).toContain("10/10/2026");
    expect(html).toContain("23/11/2026");
    expect(html).not.toContain("Referencia");
    expect(html).not.toContain("PKG-2026-10");
    expect(html).toContain("Equipaje adicional");
    expect(html).toContain("Equipaje documentado");
    expect(html).not.toContain("CHECKED_BAGGAGE");
    expect(html).toContain("Sujeto a disponibilidad.");
    expect(html).toContain("<strong>Leyenda:</strong> Todo sujeto a disponibilidad.");
    expect(html).toContain("CONDICIONES COMERCIALES");
    expect(html).toContain("15 días");
    expect(html).toContain("USD&nbsp;100,00");
    expect(html).toContain("USD&nbsp;13,00");
    expect(html).toContain("USD&nbsp;113,00");
    expect(html).toContain('<footer class="quote-footer">');

    const body = html.slice(html.indexOf("<body>"));
    [
      "supplier",
      "proveedor",
      "purchase price",
      "margin",
      "margen",
      "exchange rate",
      "tipo de cambio",
      "tenantId",
      "createdBy",
    ].forEach((value) => expect(body.toLowerCase()).not.toContain(value.toLowerCase()));
  });

  it("omits travel and payment term when they do not apply", () => {
    const proposal = buildProposal();
    proposal.travel = null;
    proposal.paymentTerms = {
      condition: PaymentConditionType.CASH,
      termValue: null,
      termUnit: null,
    };

    const html = commercialProposalTemplate(proposal);

    expect(html).toContain("Sin viaje asociado");
    expect(html).not.toContain("Plazo de pago");
    expect(html).toContain("Contado");
  });

  it("omits the optional customer note block when a service has no note", () => {
    const proposal = buildProposal();
    proposal.services[0].notes = null;
    proposal.quotationDisclaimer = null;

    const html = commercialProposalTemplate(proposal);

    expect(html).not.toContain("Sujeto a disponibilidad.");
    expect(html).not.toContain("<strong>Nota</strong>");
  });

  it("renders an escaped multiline tenant disclaimer separately from observations", () => {
    const proposal = buildProposal();
    proposal.quotationDisclaimer = '<script>alert("x")</script>\nSegunda línea & condiciones';

    const html = commercialProposalTemplate(proposal);

    expect(html).toContain("<strong>Leyenda:</strong> &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;\nSegunda línea &amp; condiciones");
    expect(html).not.toContain('<script>alert("x")</script>');
    expect(html).toContain(".conditions-disclaimer { white-space: pre-line; }");
    expect(html).toContain("<strong>Observaciones:</strong> Precios válidos durante el plazo indicado.");
  });
});

function buildProposal(): CommercialProposalPdfDto {
  return {
    company: {
      name: "Viajes & Compañía",
      legalId: "3-101-123456",
      contactEmail: "ventas@example.com",
      contactPhone: "+506 2222-2222",
      businessAddress: "San José, Costa Rica",
      primaryColor: "#123456",
      logoSrc: "https://example.com/logo.png",
    },
    proposalNumber: "AS-2026-0042",
    issuedAt: "2026-11-06",
    validUntil: "2026-11-23",
    currency: AdditionalServiceCurrency.USD,
    customer: {
      fullName: "Ana <Cliente>",
      identification: "1-1111-1111",
      email: "ana@example.com",
      phone: "+506 8888-8888",
    },
    travel: {
      travelType: AdditionalServiceTravelType.INTERNATIONAL,
      reference: "PKG-2026-10",
      name: "Europa 2026",
      destination: "España",
      departureDate: "2026-10-01T00:00:00.000Z",
      returnDate: "2026-10-10T00:00:00.000Z",
    },
    services: [
      {
        name: "Equipaje adicional",
        details: [
          { label: "Tipo de equipaje", value: "Equipaje documentado" },
          { label: "Peso", value: "23 kg" },
        ],
        participants: [
          {
            role: "HOLDER",
            fullName: "Ana Cliente",
            identification: "1-1111-1111",
          },
        ],
        notes: "Sujeto a disponibilidad.",
        subtotal: "100.00",
        vatPercentage: "13.00",
        vatAmount: "13.00",
        total: "113.00",
      },
    ],
    paymentTerms: {
      condition: PaymentConditionType.CREDIT,
      termValue: 15,
      termUnit: PaymentTermUnit.DAYS,
    },
    observations: "Precios válidos durante el plazo indicado.",
    quotationDisclaimer: "Todo sujeto a disponibilidad.",
    subtotal: "100.00",
    vatTotal: "13.00",
    total: "113.00",
  };
}
