declare module "pdfkit/js/pdfkit.standalone.js" {
  import PDFDocument = require("pdfkit");
  export default PDFDocument;
}
declare module "*.woff?inline" {
  const data: string;
  export default data;
}
