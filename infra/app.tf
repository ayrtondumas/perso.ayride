# Shared with perso.athlete: Strava allows a single application per account.
locals {
  strava_parameters = "/clients/strava"
}

data "aws_apigatewayv2_api" "ayride" {
  api_id = var.api_id
}

resource "aws_cloudwatch_log_group" "app" {
  name              = "/aws/lambda/ayride-app"
  retention_in_days = 14
}

data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

data "aws_iam_policy_document" "app" {
  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.app.arn}:*"]
  }

  statement {
    actions   = ["ssm:GetParameter"]
    resources = ["arn:aws:ssm:${var.region}:${var.account_id}:parameter${local.strava_parameters}/*"]
  }
}

resource "aws_iam_role" "app" {
  name                 = "ayride-app"
  assume_role_policy   = data.aws_iam_policy_document.assume.json
  permissions_boundary = "arn:aws:iam::${var.account_id}:policy/ayride-boundary"
}

resource "aws_iam_role_policy" "app" {
  name   = "ayride-app"
  role   = aws_iam_role.app.id
  policy = data.aws_iam_policy_document.app.json
}

data "archive_file" "app" {
  type        = "zip"
  source_dir  = "${path.module}/../api"
  output_path = "${path.module}/build/app.zip"
}

resource "aws_lambda_function" "app" {
  function_name    = "ayride-app"
  role             = aws_iam_role.app.arn
  runtime          = "nodejs24.x"
  architectures    = ["arm64"]
  handler          = "handler.handler"
  filename         = data.archive_file.app.output_path
  source_code_hash = data.archive_file.app.output_base64sha256
  memory_size      = 256
  timeout          = 15

  environment {
    variables = {
      BASE_URL          = "https://ayride.tonton.company"
      STRAVA_PARAMETERS = local.strava_parameters
    }
  }

  depends_on = [aws_cloudwatch_log_group.app, aws_iam_role_policy.app]
}

resource "aws_lambda_permission" "api" {
  statement_id  = "AllowApiGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.app.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${data.aws_apigatewayv2_api.ayride.execution_arn}/*/*"
}

resource "aws_apigatewayv2_integration" "app" {
  api_id                 = var.api_id
  integration_type       = "AWS_PROXY"
  integration_method     = "POST"
  integration_uri        = aws_lambda_function.app.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "app" {
  api_id    = var.api_id
  route_key = "$default"
  target    = "integrations/${aws_apigatewayv2_integration.app.id}"
}
