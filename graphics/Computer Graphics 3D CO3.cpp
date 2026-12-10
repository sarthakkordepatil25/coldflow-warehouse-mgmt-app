#if defined(__APPLE__)
#define GL_SILENCE_DEPRECATION
#include <OpenGL/gl.h>
#include <OpenGL/glu.h>
#include <GLUT/glut.h>
#else
#include <GL/freeglut.h>
#include <GL/gl.h>
#include <GL/glu.h>
#endif
#include <cstdio>
#include <cstdlib>
#include <cmath>
#include <algorithm>
#include <string>

// ColdFlow 3D Computer Graphics Educational Module
// CO1: 3D Scene Modeling & Primitives
// CO2: Geometric Transformations (Translation, Rotation, Scaling)
// CO3: Computer Arithmetic & Visualization
// CO4: Projections & Views (Perspective, Orthographic Top, Orthographic Front)
// CO5: Cohen-Sutherland 2D Line Clipping Algorithm
// CO6: Procedural OpenGL 2D Textures & Lighting

float moveX = 0.0f, moveZ = 0.0f, sceneScale = 1.0f, sceneAngle = 0.0f;
float cameraAngle = 0.0f;
int selectedZone = 1;
int operandA = 13, operandB = 5, arithmeticOp = 0;
float temperature[6] = {-18.0f, -16.5f, 3.5f, 4.0f, 22.0f, 21.0f};
float targetTemp[6] = {-18.0f, -18.0f, 4.0f, 4.0f, 22.0f, 22.0f};

// CO4: View / Projection Modes
enum class ViewMode { Perspective, OrthographicTop, OrthographicFront };
static ViewMode viewMode = ViewMode::Perspective;

// CO5: Cohen-Sutherland 2D Line Clipping
static bool clippingEnabled = true;

// CO6: Procedural Texture IDs
static GLuint texFloor = 0;
static GLuint texCrate = 0;

void drawText(float x, float y, const char* s) {
    glRasterPos2f(x, y);
    for (int i = 0; s[i] != '\0'; ++i) {
        glutBitmapCharacter(GLUT_BITMAP_8_BY_13, s[i]);
    }
}

void statusColor(int z) {
    float diff = std::fabs(temperature[z - 1] - targetTemp[z - 1]);
    if (diff <= 1.5f) glColor3f(0.18f, 0.78f, 0.36f);
    else if (diff <= 3.0f) glColor3f(1.0f, 0.66f, 0.12f);
    else glColor3f(0.92f, 0.20f, 0.18f);
}

void solidBox(float x, float y, float z, float sx, float sy, float sz) {
    glPushMatrix();
    glTranslatef(x, y, z);
    glScalef(sx, sy, sz);
    glutSolidCube(1.0);
    glPopMatrix();
}

void wireBox(float x, float y, float z, float sx, float sy, float sz) {
    glPushMatrix();
    glTranslatef(x, y, z);
    glScalef(sx, sy, sz);
    glutWireCube(1.0);
    glPopMatrix();
}

// Draw a textured cube with explicit texture coordinates (CO6)
void drawTexturedBox(float x, float y, float z, float sx, float sy, float sz) {
    glPushMatrix();
    glTranslatef(x, y, z);
    float hx = sx * 0.5f, hy = sy * 0.5f, hz = sz * 0.5f;

    glBegin(GL_QUADS);
    // Front Face
    glNormal3f(0.0f, 0.0f, 1.0f);
    glTexCoord2f(0.0f, 0.0f); glVertex3f(-hx, -hy,  hz);
    glTexCoord2f(1.0f, 0.0f); glVertex3f( hx, -hy,  hz);
    glTexCoord2f(1.0f, 1.0f); glVertex3f( hx,  hy,  hz);
    glTexCoord2f(0.0f, 1.0f); glVertex3f(-hx,  hy,  hz);
    // Back Face
    glNormal3f(0.0f, 0.0f, -1.0f);
    glTexCoord2f(1.0f, 0.0f); glVertex3f(-hx, -hy, -hz);
    glTexCoord2f(1.0f, 1.0f); glVertex3f(-hx,  hy, -hz);
    glTexCoord2f(0.0f, 1.0f); glVertex3f( hx,  hy, -hz);
    glTexCoord2f(0.0f, 0.0f); glVertex3f( hx, -hy, -hz);
    // Top Face
    glNormal3f(0.0f, 1.0f, 0.0f);
    glTexCoord2f(0.0f, 1.0f); glVertex3f(-hx,  hy, -hz);
    glTexCoord2f(0.0f, 0.0f); glVertex3f(-hx,  hy,  hz);
    glTexCoord2f(1.0f, 0.0f); glVertex3f( hx,  hy,  hz);
    glTexCoord2f(1.0f, 1.0f); glVertex3f( hx,  hy, -hz);
    // Bottom Face
    glNormal3f(0.0f, -1.0f, 0.0f);
    glTexCoord2f(1.0f, 1.0f); glVertex3f(-hx, -hy, -hz);
    glTexCoord2f(0.0f, 1.0f); glVertex3f( hx, -hy, -hz);
    glTexCoord2f(0.0f, 0.0f); glVertex3f( hx, -hy,  hz);
    glTexCoord2f(1.0f, 0.0f); glVertex3f(-hx, -hy,  hz);
    // Right face
    glNormal3f(1.0f, 0.0f, 0.0f);
    glTexCoord2f(1.0f, 0.0f); glVertex3f( hx, -hy, -hz);
    glTexCoord2f(1.0f, 1.0f); glVertex3f( hx,  hy, -hz);
    glTexCoord2f(0.0f, 1.0f); glVertex3f( hx,  hy,  hz);
    glTexCoord2f(0.0f, 0.0f); glVertex3f( hx, -hy,  hz);
    // Left Face
    glNormal3f(-1.0f, 0.0f, 0.0f);
    glTexCoord2f(0.0f, 0.0f); glVertex3f(-hx, -hy, -hz);
    glTexCoord2f(1.0f, 0.0f); glVertex3f(-hx, -hy,  hz);
    glTexCoord2f(1.0f, 1.0f); glVertex3f(-hx,  hy,  hz);
    glTexCoord2f(0.0f, 1.0f); glVertex3f(-hx,  hy, -hz);
    glEnd();

    glPopMatrix();
}

void drawRack(float x, float z) {
    // Steel uprights and shelves
    glColor3f(0.58f, 0.68f, 0.78f);
    solidBox(x - 0.42f, 0.75f, z, 0.07f, 1.5f, 0.07f);
    solidBox(x + 0.42f, 0.75f, z, 0.07f, 1.5f, 0.07f);
    for (int level = 0; level < 3; ++level) {
        float y = 0.25f + level * 0.48f;
        solidBox(x, y, z, 0.9f, 0.06f, 0.52f);
    }

    // Cartons on rack shelves - rendered with procedural crate texture (CO6)
    glEnable(GL_TEXTURE_2D);
    glBindTexture(GL_TEXTURE_2D, texCrate);
    for (int level = 0; level < 3; ++level) {
        float y = 0.39f + level * 0.48f;
        for (int c = 0; c < 2; ++c) {
            glColor3f(0.9f + 0.05f * c, 0.85f + 0.05f * level, 0.75f);
            drawTexturedBox(x - 0.20f + c * 0.40f, y, z, 0.30f, 0.22f, 0.30f);
        }
    }
    glDisable(GL_TEXTURE_2D);
}

void drawZone(float x, float z, int zoneId) {
    glPushMatrix();
    glTranslatef(x, 0.0f, z);

    if (zoneId == selectedZone) {
        glScalef(1.08f, 1.0f, 1.08f);
    }

    // Floor platform
    statusColor(zoneId);
    solidBox(0.0f, -0.08f, 0.0f, 2.35f, 0.16f, 2.05f);

    // Perimeter frame
    glColor3f(zoneId == selectedZone ? 1.0f : 0.72f,
              zoneId == selectedZone ? 0.92f : 0.80f,
              zoneId == selectedZone ? 0.25f : 0.90f);
    wireBox(0.0f, 0.85f, 0.0f, 2.35f, 1.75f, 2.05f);

    drawRack(-0.55f, -0.30f);
    drawRack(0.55f, -0.30f);

    // Status indicator bulb
    statusColor(zoneId);
    solidBox(0.0f, 1.80f, 0.90f, 0.72f, 0.18f, 0.12f);
    glPopMatrix();
}

void drawWarehouse3D() {
    glPushMatrix();
    glTranslatef(moveX, 0.0f, moveZ);
    glRotatef(sceneAngle, 0.0f, 1.0f, 0.0f);
    glScalef(sceneScale, sceneScale, sceneScale);

    // Textured concrete floor plane (CO6)
    glEnable(GL_TEXTURE_2D);
    glBindTexture(GL_TEXTURE_2D, texFloor);
    glColor3f(0.85f, 0.88f, 0.92f);
    glNormal3f(0.0f, 1.0f, 0.0f);
    glBegin(GL_QUADS);
    glTexCoord2f(0.0f, 0.0f);   glVertex3f(-12.0f, -0.19f, -10.0f);
    glTexCoord2f(12.0f, 0.0f);  glVertex3f( 12.0f, -0.19f, -10.0f);
    glTexCoord2f(12.0f, 10.0f); glVertex3f( 12.0f, -0.19f,  10.0f);
    glTexCoord2f(0.0f, 10.0f);  glVertex3f(-12.0f, -0.19f,  10.0f);
    glEnd();
    glDisable(GL_TEXTURE_2D);

    // Six warehouse zones in 2x3 layout
    drawZone(-2.6f, -2.2f, 1);
    drawZone( 0.0f, -2.2f, 2);
    drawZone( 2.6f, -2.2f, 3);
    drawZone(-2.6f,  0.2f, 4);
    drawZone( 0.0f,  0.2f, 5);
    drawZone( 2.6f,  0.2f, 6);

    // Roof beam structure
    glColor3f(0.40f, 0.50f, 0.62f);
    solidBox(0.0f, 2.05f, -1.0f, 8.1f, 0.12f, 5.2f);
    glPopMatrix();
}

std::string toBinary(unsigned int v) {
    std::string s;
    for (int i = 7; i >= 0; --i) s += ((v >> i) & 1U) ? '1' : '0';
    return s;
}

// CO6: Procedural Texture Generation in Memory
void generateCheckerTexture(GLuint &texId, bool isCrate) {
    const int width = 64;
    const int height = 64;
    GLubyte image[height][width][3];

    for (int i = 0; i < height; ++i) {
        for (int j = 0; j < width; ++j) {
            if (isCrate) {
                // Wooden pallet / crate pattern with slats and grain
                bool isBorder = (i < 3 || i >= height - 3 || j < 3 || j >= width - 3 || (i % 16 < 2));
                bool isCross = (std::abs(i - j) < 2 || std::abs(i - (width - j)) < 2);
                if (isBorder || isCross) {
                    image[i][j][0] = 110; image[i][j][1] = 68;  image[i][j][2] = 34;  // dark brown
                } else {
                    int grain = (i * 3 + j * 7) % 20;
                    image[i][j][0] = (GLubyte)(180 + grain);
                    image[i][j][1] = (GLubyte)(130 + grain);
                    image[i][j][2] = (GLubyte)(80 + grain);  // light timber
                }
            } else {
                // Concrete floor tile pattern with expansion joint grid
                bool isJoint = (i % 16 == 0 || j % 16 == 0);
                if (isJoint) {
                    image[i][j][0] = 45; image[i][j][1] = 52; image[i][j][2] = 62;  // dark grout joint
                } else {
                    int noise = (i * 13 + j * 17) % 24;
                    image[i][j][0] = (GLubyte)(140 + noise);
                    image[i][j][1] = (GLubyte)(145 + noise);
                    image[i][j][2] = (GLubyte)(155 + noise);  // polished concrete gray
                }
            }
        }
    }

    glGenTextures(1, &texId);
    glBindTexture(GL_TEXTURE_2D, texId);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_REPEAT);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_REPEAT);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR);
    gluBuild2DMipmaps(GL_TEXTURE_2D, GL_RGB, width, height, GL_RGB, GL_UNSIGNED_BYTE, image);
    glBindTexture(GL_TEXTURE_2D, 0);
}

void initTextures() {
    generateCheckerTexture(texFloor, false);
    generateCheckerTexture(texCrate, true);
}

// CO5: Cohen-Sutherland 2D Line Clipping Algorithm
const int CS_INSIDE = 0; // 0000
const int CS_LEFT   = 1; // 0001
const int CS_RIGHT  = 2; // 0010
const int CS_BOTTOM = 4; // 0100
const int CS_TOP    = 8; // 1000

int computeOutCode(float x, float y, float xmin, float xmax, float ymin, float ymax) {
    int code = CS_INSIDE;
    if (x < xmin)      code |= CS_LEFT;
    else if (x > xmax) code |= CS_RIGHT;
    if (y < ymin)      code |= CS_BOTTOM;
    else if (y > ymax) code |= CS_TOP;
    return code;
}

bool cohenSutherlandClip(float &x0, float &y0, float &x1, float &y1,
                         float xmin, float xmax, float ymin, float ymax,
                         int &outCode0, int &outCode1) {
    outCode0 = computeOutCode(x0, y0, xmin, xmax, ymin, ymax);
    outCode1 = computeOutCode(x1, y1, xmin, xmax, ymin, ymax);
    bool accept = false;

    while (true) {
        if ((outCode0 | outCode1) == 0) {
            // Trivially accepted
            accept = true;
            break;
        } else if (outCode0 & outCode1) {
            // Trivially rejected
            break;
        } else {
            // Calculate intersection point
            float x = 0.0f, y = 0.0f;
            int outCodeOut = outCode0 ? outCode0 : outCode1;

            if (outCodeOut & CS_TOP) {
                x = x0 + (x1 - x0) * (ymax - y0) / (y1 - y0);
                y = ymax;
            } else if (outCodeOut & CS_BOTTOM) {
                x = x0 + (x1 - x0) * (ymin - y0) / (y1 - y0);
                y = ymin;
            } else if (outCodeOut & CS_RIGHT) {
                y = y0 + (y1 - y0) * (xmax - x0) / (x1 - x0);
                x = xmax;
            } else if (outCodeOut & CS_LEFT) {
                y = y0 + (y1 - y0) * (xmin - x0) / (x1 - x0);
                x = xmin;
            }

            if (outCodeOut == outCode0) {
                x0 = x; y0 = y;
                outCode0 = computeOutCode(x0, y0, xmin, xmax, ymin, ymax);
            } else {
                x1 = x; y1 = y;
                outCode1 = computeOutCode(x1, y1, xmin, xmax, ymin, ymax);
            }
        }
    }
    return accept;
}

// 2D HUD and Overlay
void drawOverlay() {
    int w = glutGet(GLUT_WINDOW_WIDTH), h = glutGet(GLUT_WINDOW_HEIGHT);
    glMatrixMode(GL_PROJECTION);
    glPushMatrix();
    glLoadIdentity();
    gluOrtho2D(0, w, 0, h);
    glMatrixMode(GL_MODELVIEW);
    glPushMatrix();
    glLoadIdentity();
    glDisable(GL_DEPTH_TEST);

    // Header banner
    glColor3f(0.92f, 0.96f, 1.0f);
    drawText(18, h - 25, "COLDFLOW 3D - SMART COLD-CHAIN WAREHOUSE (CG CO1-CO6)");

    const char* viewName = (viewMode == ViewMode::Perspective) ? "3D PERSPECTIVE [P]" :
                           (viewMode == ViewMode::OrthographicTop) ? "ORTHOGRAPHIC TOP [T]" : "ORTHOGRAPHIC FRONT [F]";
    char s[256];
    std::snprintf(s, sizeof(s), "CO4 Active View: %s | CO5 Clipping: %s [C] | CO6 Textures: ACTIVE",
                  viewName, clippingEnabled ? "ON" : "OFF");
    glColor3f(0.22f, 0.74f, 0.97f);
    drawText(18, h - 45, s);

    std::snprintf(s, sizeof(s), "Selected Zone: %d | Temp: %.1f C | Target: %.1f C",
                  selectedZone, temperature[selectedZone - 1], targetTemp[selectedZone - 1]);
    glColor3f(0.85f, 0.90f, 0.95f);
    drawText(18, h - 65, s);

    // CO3 Computer Arithmetic
    long long result = 0;
    const char* opName = "ADDITION";
    if (arithmeticOp == 0) result = operandA + operandB;
    if (arithmeticOp == 1) { result = operandA - operandB; opName = "SUBTRACTION"; }
    if (arithmeticOp == 2) { result = (long long)operandA * operandB; opName = "MULTIPLICATION"; }
    if (arithmeticOp == 3) { opName = "DIVISION"; if (operandB != 0) result = operandA / operandB; }

    int right = std::max(18, w - 340);
    std::snprintf(s, sizeof(s), "CO3 ALU: %s", opName);
    glColor3f(0.96f, 0.62f, 0.07f);
    drawText(right, h - 25, s);
    std::snprintf(s, sizeof(s), "A = %d (Bin: %s)", operandA, toBinary((unsigned)operandA).c_str());
    glColor3f(0.85f, 0.90f, 0.95f);
    drawText(right, h - 45, s);
    std::snprintf(s, sizeof(s), "B = %d (Bin: %s)", operandB, toBinary((unsigned)operandB).c_str());
    drawText(right, h - 65, s);
    if (arithmeticOp == 3 && operandB == 0) {
        drawText(right, h - 85, "Result: Division by zero");
    } else {
        std::snprintf(s, sizeof(s), "Result = %lld", result);
        drawText(right, h - 85, s);
    }

    // CO5: 2D Minimap Floor-Plan with Cohen-Sutherland Clipping
    if (clippingEnabled) {
        int mapX = w - 240, mapY = 25, mapW = 210, mapH = 150;

        // Minimap background
        glColor4f(0.05f, 0.08f, 0.15f, 0.85f);
        glBegin(GL_QUADS);
        glVertex2i(mapX, mapY);
        glVertex2i(mapX + mapW, mapY);
        glVertex2i(mapX + mapW, mapY + mapH);
        glVertex2i(mapX, mapY + mapH);
        glEnd();

        // Minimap Title
        glColor3f(0.22f, 0.74f, 0.97f);
        drawText(mapX + 10, mapY + mapH - 16, "CO5: Floor-Plan Clip Window");

        // Clipping Window Rectangle (Screen Coordinates)
        float winXmin = mapX + 35, winXmax = mapX + mapW - 35;
        float winYmin = mapY + 25, winYmax = mapY + mapH - 30;

        // Draw clip window boundary (Amber)
        glColor3f(0.96f, 0.62f, 0.07f);
        glLineWidth(2.0f);
        glBegin(GL_LINE_LOOP);
        glVertex2f(winXmin, winYmin);
        glVertex2f(winXmax, winYmin);
        glVertex2f(winXmax, winYmax);
        glVertex2f(winXmin, winYmax);
        glEnd();

        // Sample aisle/corridor lines across warehouse
        struct SampleLine { float x0, y0, x1, y1; };
        SampleLine aisles[] = {
            {mapX + 10.0f, winYmin + 15.0f, mapX + mapW - 10.0f, winYmin + 15.0f},
            {mapX + 10.0f, winYmax - 15.0f, mapX + mapW - 10.0f, winYmax - 15.0f},
            {winXmin + 30.0f, mapY + 10.0f, winXmin + 30.0f, mapY + mapH - 10.0f},
            {winXmax - 30.0f, mapY + 10.0f, winXmax - 30.0f, mapY + mapH - 10.0f},
            {mapX + 15.0f, mapY + 15.0f, mapX + mapW - 15.0f, mapY + mapH - 15.0f}
        };

        for (const auto& line : aisles) {
            // Draw original unclipped line in faint red
            glColor3f(0.55f, 0.20f, 0.25f);
            glLineWidth(1.0f);
            glBegin(GL_LINES);
            glVertex2f(line.x0, line.y0);
            glVertex2f(line.x1, line.y1);
            glEnd();

            // Run Cohen-Sutherland Clipping
            float cx0 = line.x0, cy0 = line.y0, cx1 = line.x1, cy1 = line.y1;
            int code0 = 0, code1 = 0;
            if (cohenSutherlandClip(cx0, cy0, cx1, cy1, winXmin, winXmax, winYmin, winYmax, code0, code1)) {
                // Draw clipped segment inside window in bright green
                glColor3f(0.18f, 0.88f, 0.42f);
                glLineWidth(2.5f);
                glBegin(GL_LINES);
                glVertex2f(cx0, cy0);
                glVertex2f(cx1, cy1);
                glEnd();
            }
        }
        glLineWidth(1.0f);
    }

    // Navigation and Help text
    glColor3f(0.70f, 0.78f, 0.88f);
    drawText(18, 68, "CO4 Views: 'P' Perspective 3D | 'T' Ortho Top | 'F' Ortho Front");
    drawText(18, 48, "CO5 Clipping: 'C' Toggle Floor-Plan Minimap | CO6: Procedural Textures (Concrete/Crate)");
    drawText(18, 28, "W/S/A/D: Move | Q/E: Rotate | +/-: Scale | 1-6: Zone | F1-F4: ALU Ops | ESC: Exit");

    glEnable(GL_DEPTH_TEST);
    glPopMatrix();
    glMatrixMode(GL_PROJECTION);
    glPopMatrix();
    glMatrixMode(GL_MODELVIEW);
}

void applyProjection(int w, int h) {
    if (h == 0) h = 1;
    glViewport(0, 0, w, h);
    glMatrixMode(GL_PROJECTION);
    glLoadIdentity();

    float aspect = (float)w / (float)h;

    // CO4: Switch between 3D Perspective and 2D Orthographic projections
    if (viewMode == ViewMode::Perspective) {
        gluPerspective(45.0, aspect, 1.0, 100.0);
    } else if (viewMode == ViewMode::OrthographicTop) {
        float orthoSize = 8.0f;
        glOrtho(-orthoSize * aspect, orthoSize * aspect, -orthoSize, orthoSize, -30.0, 30.0);
    } else if (viewMode == ViewMode::OrthographicFront) {
        float orthoSize = 6.0f;
        glOrtho(-orthoSize * aspect, orthoSize * aspect, -orthoSize, orthoSize, -30.0, 30.0);
    }

    glMatrixMode(GL_MODELVIEW);
}

void display() {
    glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);

    int w = glutGet(GLUT_WINDOW_WIDTH), h = glutGet(GLUT_WINDOW_HEIGHT);
    applyProjection(w, h);

    glLoadIdentity();

    // CO4: Position camera according to active projection
    if (viewMode == ViewMode::Perspective) {
        glTranslatef(0.0f, -0.3f, -15.0f);
        glRotatef(cameraAngle, 0.0f, 1.0f, 0.0f);
        glRotatef(18.0f, 1.0f, 0.0f, 0.0f);
    } else if (viewMode == ViewMode::OrthographicTop) {
        // Look straight down along Y axis
        glRotatef(90.0f, 1.0f, 0.0f, 0.0f);
        glRotatef(cameraAngle, 0.0f, 0.0f, 1.0f);
    } else if (viewMode == ViewMode::OrthographicFront) {
        // Look straight at warehouse front elevation
        glTranslatef(0.0f, -1.2f, -10.0f);
    }

    // Lighting (GL_LIGHT0)
    glEnable(GL_LIGHTING);
    glEnable(GL_LIGHT0);
    glEnable(GL_COLOR_MATERIAL);

    GLfloat lightPos[] = {-5.0f, 8.0f, 6.0f, 1.0f};
    GLfloat lightAmbient[] = {0.25f, 0.28f, 0.35f, 1.0f};
    GLfloat lightDiffuse[] = {0.85f, 0.88f, 0.95f, 1.0f};

    glLightfv(GL_LIGHT0, GL_POSITION, lightPos);
    glLightfv(GL_LIGHT0, GL_AMBIENT, lightAmbient);
    glLightfv(GL_LIGHT0, GL_DIFFUSE, lightDiffuse);
    glColorMaterial(GL_FRONT_AND_BACK, GL_AMBIENT_AND_DIFFUSE);

    drawWarehouse3D();

    glDisable(GL_LIGHTING);

    drawOverlay();
    glutSwapBuffers();
}

void keyboard(unsigned char key, int, int) {
    switch (key) {
        case 'w': case 'W': moveZ -= 0.25f; break;
        case 's': case 'S': moveZ += 0.25f; break;
        case 'a': case 'A': moveX -= 0.25f; break;
        case 'd': case 'D': moveX += 0.25f; break;
        case '+': case '=': sceneScale = std::min(1.5f, sceneScale + 0.05f); break;
        case '-': sceneScale = std::max(0.55f, sceneScale - 0.05f); break;
        case 'q': case 'Q': sceneAngle += 5.0f; break;
        case 'e': case 'E': sceneAngle -= 5.0f; break;
        case '1': selectedZone = 1; break;
        case '2': selectedZone = 2; break;
        case '3': selectedZone = 3; break;
        case '4': selectedZone = 4; break;
        case '5': selectedZone = 5; break;
        case '6': selectedZone = 6; break;
        case '[': operandA = std::max(0, operandA - 1); break;
        case ']': operandA = std::min(99, operandA + 1); break;
        case ';': operandB = std::max(0, operandB - 1); break;
        case '\'': operandB = std::min(99, operandB + 1); break;
        // CO4 View toggles
        case 'p': case 'P': viewMode = ViewMode::Perspective; break;
        case 't': case 'T': viewMode = ViewMode::OrthographicTop; break;
        case 'f': case 'F': viewMode = ViewMode::OrthographicFront; break;
        // CO5 Clipping toggle
        case 'c': case 'C': clippingEnabled = !clippingEnabled; break;
        case 'r': case 'R':
            moveX = moveZ = sceneAngle = cameraAngle = 0.0f;
            sceneScale = 1.0f; selectedZone = 1;
            viewMode = ViewMode::Perspective;
            break;
        case 27: std::exit(0);
    }
    glutPostRedisplay();
}

void specialKeyboard(int key, int, int) {
    if (key == GLUT_KEY_F1) arithmeticOp = 0;
    if (key == GLUT_KEY_F2) arithmeticOp = 1;
    if (key == GLUT_KEY_F3) arithmeticOp = 2;
    if (key == GLUT_KEY_F4) arithmeticOp = 3;
    if (key == GLUT_KEY_LEFT)  cameraAngle -= 5.0f;
    if (key == GLUT_KEY_RIGHT) cameraAngle += 5.0f;
    glutPostRedisplay();
}

void reshape(int w, int h) {
    applyProjection(w, h);
}

int main(int argc, char** argv) {
    glutInit(&argc, argv);
    glutInitDisplayMode(GLUT_DOUBLE | GLUT_RGB | GLUT_DEPTH);
    glutInitWindowSize(1280, 800);
    glutCreateWindow("ColdFlow 3D - Computer Graphics CO1-CO6");
    glClearColor(0.035f, 0.055f, 0.085f, 1.0f);
    glEnable(GL_DEPTH_TEST);
    glEnable(GL_NORMALIZE);

    initTextures();

    glutDisplayFunc(display);
    glutKeyboardFunc(keyboard);
    glutSpecialFunc(specialKeyboard);
    glutReshapeFunc(reshape);
    glutMainLoop();
    return 0;
}
